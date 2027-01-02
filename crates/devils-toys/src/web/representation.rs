//! Build HTTP validators from the final, authorized representation. Cached
//! requests still pass session, membership, version and visibility checks.
use super::*;
use sha2::{Digest, Sha256};
fn matches_etag(headers: &HeaderMap, tag: &str) -> bool {
    if headers
        .get(header::CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            value
                .split(',')
                .any(|v| v.trim().eq_ignore_ascii_case("no-cache"))
        })
    {
        return false;
    }
    let expected = tag.trim_start_matches("W/");
    headers.get_all(header::IF_NONE_MATCH).iter().any(|value| {
        value.to_str().is_ok_and(|items| {
            items.split(',').any(|v| {
                let v = v.trim();
                v == "*" || v.trim_start_matches("W/") == expected
            })
        })
    })
}
fn cacheable(output: &Output) -> bool {
    output.status == 200
        && !output
            .headers
            .get("cache-control")
            .is_some_and(|s| s.contains("no-store"))
}
fn validate(output: &mut Output, headers: &HeaderMap, tag: String) -> bool {
    let fresh = matches_etag(headers, &tag);
    output.headers.insert("etag".into(), tag);
    if fresh {
        output.status = 304;
        for header in ["content-type", "content-length", "content-range"] {
            output.headers.remove(header);
        }
    }
    fresh
}
pub(super) fn bytes(
    mut output: Output,
    body: Bytes,
    headers: &HeaderMap,
    ranges: bool,
) -> Result<Response> {
    if cacheable(&output) {
        let tag = format!("\"{}\"", hex::encode(Sha256::digest(&body)));
        if validate(&mut output, headers, tag) {
            return response(output, Body::empty());
        }
    }
    let mut body = body;
    if ranges {
        let length = body.len() as u64;
        let Some((start, count)) = select(&mut output, headers, length) else {
            return Ok(unsatisfied(length));
        };
        body = body.slice(start as usize..(start + count) as usize);
    }
    response(output, Body::from(body))
}
pub(super) fn unsatisfied(len: u64) -> Response {
    (
        StatusCode::RANGE_NOT_SATISFIABLE,
        [(header::CONTENT_RANGE, format!("bytes */{len}"))],
    )
        .into_response()
}
pub(super) fn select(output: &mut Output, headers: &HeaderMap, len: u64) -> Option<(u64, u64)> {
    output
        .headers
        .insert("accept-ranges".into(), "bytes".into());
    let allow = headers.get(header::IF_RANGE).is_none_or(|expected| {
        expected.to_str().is_ok_and(|value| {
            ["etag", "last-modified"].iter().any(|&name| {
                output
                    .headers
                    .get(name)
                    .is_some_and(|v| v == value && !v.starts_with("W/"))
            })
        })
    });
    let (lo, count) = if allow
        && let Some(value) = headers.get(header::RANGE).and_then(|s| s.to_str().ok())
        && value.starts_with("bytes=")
        && !value.contains(',')
    {
        let (lo, hi) = range(value, len)?;
        output.status = 206;
        output
            .headers
            .insert("content-range".into(), format!("bytes {lo}-{hi}/{len}"));
        (lo, hi - lo + 1)
    } else {
        (0, len)
    };
    output
        .headers
        .insert("content-length".into(), count.to_string());
    Some((lo, count))
}
pub(super) fn check_file(
    output: &mut Output,
    headers: &HeaderMap,
    meta: &std::fs::Metadata,
) -> bool {
    let Ok(modified) = meta.modified() else {
        return false;
    };
    let date = httpdate::fmt_http_date(modified);
    output.headers.insert("last-modified".into(), date);
    if cacheable(output)
        && let Ok(t) = modified.duration_since(std::time::UNIX_EPOCH)
    {
        let tag = format!("W/\"{:x}-{:x}\"", meta.len(), t.as_nanos());
        return validate(output, headers, tag);
    }
    false
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn weak_and_multiple_validators() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::IF_NONE_MATCH,
            "\"unrelated\", W/\"current\"".parse().unwrap(),
        );
        assert!(matches_etag(&headers, "\"current\""));
        assert!(!matches_etag(&headers, "\"different\""));
        headers.insert(header::CACHE_CONTROL, "private, no-cache".parse().unwrap());
        assert!(!matches_etag(&headers, "\"current\""));
    }
}
