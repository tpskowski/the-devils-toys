//! Receive only the fields explicitly declared for this endpoint. Staging
//! files are owned by the request, including disconnect and rejection paths.
use crate::{app::Upload, config::Config};
use axum::extract::{FromRequest, Multipart, Request};
use serde_json::{Value, json};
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
    let mut form = Multipart::from_request(request, &())
        .await
        .map_err(|_| "INVALID_MULTIPART")?;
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
                .unwrap_or("application/octet-stream")
                .split(';')
                .next()
                .unwrap_or("")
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
