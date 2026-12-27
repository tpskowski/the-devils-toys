//! Receive only the fields explicitly declared for this endpoint. Staging
//! files are owned by the request, including disconnect and rejection paths.
use crate::{app::Upload, config::Config};
use axum::{body::BodyDataStream, extract::Request, http::header};
use futures_util::StreamExt;
use multer::Multipart;
use serde_json::{Value, json};
use std::time::Duration;
use tempfile::TempPath;
use tokio::io::AsyncWriteExt;

pub fn add_field(fields: &mut Value, key: &str, value: String) {
    if key == "__proto__" {
        return;
    }
    match &mut fields[key] {
        Value::Null => fields[key] = json!(value),
        Value::Array(items) => items.push(json!(value)),
        current => {
            *current = json!([*current, value]);
        }
    }
}
type Refusal = &'static str;

fn write_error(error: std::io::Error) -> Refusal {
    use std::io::ErrorKind::{QuotaExceeded, StorageFull};
    if matches!(error.kind(), StorageFull | QuotaExceeded) {
        "UPLOAD_NO_SPACE"
    } else {
        "UPLOAD_FAILED"
    }
}
pub async fn receive(
    request: Request,
    config: &Config,
    spec: &Upload,
    data: &mut Value,
) -> Result<Option<TempPath>, Refusal> {
    // Use the same parser as Axum but lend it the stream. The extractor
    // otherwise drops the unread HTTP body on an early staging failure,
    // which can surface as EPIPE on the client instead of the 4xx or 507.
    let boundary = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| multer::parse_boundary(v).ok());
    let mut stream = request.into_body().into_data_stream();
    let result = match boundary {
        Some(boundary) => spool(Multipart::new(&mut stream, boundary), config, spec, data).await,
        None => Err("INVALID_MULTIPART"),
    };
    if result.is_err() {
        drain(stream).await;
    }
    result
}

// Discard a short tail without parsing or storing any more fields. Keep
// both a byte and a time limit, including for stalled chunked requests.
pub async fn drain(mut stream: BodyDataStream) {
    let _ = tokio::time::timeout(Duration::from_secs(1), async {
        let mut remaining = 1024 * 1024;
        while let Some(Ok(bytes)) = stream.next().await {
            if bytes.len() >= remaining {
                break;
            }
            remaining -= bytes.len();
        }
    })
    .await;
}

async fn spool(
    mut form: Multipart<'_>,
    config: &Config,
    spec: &Upload,
    data: &mut Value,
) -> Result<Option<TempPath>, Refusal> {
    let mut body = json!({});
    let mut guard = None;
    let mut fields = 0usize;
    let mut total = 0usize;
    while let Some(mut field) = form.next_field().await.map_err(|_| "INVALID_MULTIPART")? {
        let key = field.name().unwrap_or("").to_owned();
        if key.len() > 100 {
            return Err("LIMIT_FIELD_KEY");
        }
        if let Some(filename) = field.file_name() {
            if filename.is_empty() {
                continue;
            }
            if key != spec.field || guard.is_some() {
                return Err("LIMIT_UNEXPECTED_FILE");
            }
            let filename = filename.rsplit(['\\', '/']).next().unwrap_or("").to_owned();
            let mime = field
                .content_type()
                .map_or("application/octet-stream", |mime| mime.essence_str())
                .to_ascii_lowercase();
            let root = config.paths.data("incoming").map_err(|_| "UPLOAD_FAILED")?;
            let (file, temp) = tempfile::Builder::new()
                .prefix("request-")
                .tempfile_in(&root)
                .map_err(write_error)?
                .into_parts();
            let mut writer =
                tokio::io::BufWriter::with_capacity(128 * 1024, tokio::fs::File::from_std(file));
            let mut size = 0u64;
            while let Some(chunk) = field.chunk().await.map_err(|_| "INVALID_MULTIPART")? {
                size += chunk.len() as u64;
                if size > spec.limit {
                    return Err("LIMIT_FILE_SIZE");
                }
                writer.write_all(&chunk).await.map_err(write_error)?;
            }
            writer.flush().await.map_err(write_error)?;
            drop(writer);
            let path = format!(
                "/data/incoming/{}",
                temp.file_name().ok_or("UPLOAD_FAILED")?.to_string_lossy()
            );
            data["upload"] = json!({"fieldname":key,"originalname":filename,"mimetype":mime,"size":size,"path":path,"encoding":"7bit"});
            if data["resource"] == "/api/rooms/:roomId/media"
                && filename.to_ascii_lowercase().ends_with(".md")
            {
                let path = temp.to_path_buf();
                data["validMarkdown"] = json!(
                    tokio::task::spawn_blocking(move || crate::uploads::markdown(&path))
                        .await
                        .map_err(|_| "UPLOAD_FAILED")?
                );
            }
            guard = Some(temp);
        } else {
            fields += 1;
            if fields > spec.max_fields.unwrap_or(1000) {
                return Err("LIMIT_FIELD_COUNT");
            }
            let mut value = Vec::new();
            while let Some(chunk) = field.chunk().await.map_err(|_| "INVALID_MULTIPART")? {
                total += chunk.len();
                if total > 8 * 1024 * 1024 || value.len() + chunk.len() > 1024 * 1024 {
                    return Err("LIMIT_FIELD_VALUE");
                }
                value.extend_from_slice(&chunk);
            }
            add_field(
                &mut body,
                &key,
                String::from_utf8_lossy(&value).into_owned(),
            );
        }
    }
    data["body"] = body;
    Ok(guard)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::{Body, Bytes};
    use futures_util::stream;
    use std::{
        convert::Infallible,
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        },
    };

    #[tokio::test]
    async fn rejected_upload_drains_a_short_tail_but_stops_at_the_byte_budget() {
        for (available, expected) in [(3, 3), (24, 16)] {
            let reads = Arc::new(AtomicUsize::new(0));
            let counter = reads.clone();
            let body = Body::from_stream(stream::iter((0..available).map(move |_| {
                counter.fetch_add(1, Ordering::Relaxed);
                Ok::<_, Infallible>(Bytes::from_static(&[1; 64 * 1024]))
            })));
            drain(body.into_data_stream()).await;
            assert_eq!(reads.load(Ordering::Relaxed), expected);
        }
    }

    #[tokio::test]
    async fn rejected_upload_does_not_wait_forever_for_a_stalled_sender() {
        let body = Body::from_stream(stream::pending::<Result<Bytes, Infallible>>());
        tokio::time::timeout(Duration::from_secs(3), drain(body.into_data_stream()))
            .await
            .expect("stalled upload held a stream permit");
    }
}
