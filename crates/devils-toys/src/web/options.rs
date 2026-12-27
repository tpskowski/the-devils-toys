//! Mirror the implicit OPTIONS replies of the existing routers. They are
//! method discovery, not permission to read or mutate any of these routes.
use super::*;
use crate::routes::Mount;
use std::collections::BTreeSet;
pub(super) async fn reply(server: &Server, path: &str, headers: &HeaderMap) -> Result<Response> {
    let game = server.config.mode == Mode::Game;
    if game {
        let path = path.to_ascii_lowercase();
        let under = |prefix: &str| {
            path.strip_prefix(prefix)
                .is_some_and(|s| s.is_empty() || s.starts_with('/'))
        };
        let keys = under(cli_keys::PATH);
        if keys || under("/api/management/themes") {
            let session = auth::session(headers).unwrap_or_default();
            let Some(who) = server.account(&session).await? else {
                return Ok(error(401, "Sign in required."));
            };
            if keys {
                if let Err((code, message)) =
                    cli_keys::require_browser(&session, &cli_keys::browser(headers), &who)
                {
                    return Ok(error(code, message));
                }
            } else if !who.is_admin {
                return Ok(error(403, "Only admins can manage themes."));
            }
        }
    }
    let mut methods = BTreeSet::new();
    let mut mount = None;
    for (index, route) in server.routes.iter().enumerate() {
        let current = if game {
            crate::routes::mount(index)
        } else {
            Mount::Game
        };
        if mount.is_some_and(|previous| current != previous) {
            break;
        }
        if match_path(&route.path, path).is_some() {
            methods.insert(route.method.as_str());
            mount = Some(current);
        }
    }
    if methods.is_empty() || mount == Some(Mount::Direct) {
        methods.insert("GET");
    }
    if methods.contains("GET") {
        methods.insert("HEAD");
    }
    let allow = methods.into_iter().collect::<Vec<_>>().join(", ");
    Ok(Response::builder()
        .header(header::ALLOW, &allow)
        .header(header::CONTENT_TYPE, "text/plain")
        .body(Body::from(allow))?)
}
