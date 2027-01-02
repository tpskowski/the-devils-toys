mod options;
mod representation;
use crate::{
    app::{App, Output, Route, Task},
    auth::{self, error},
    cli_keys::{self, Access, Grant},
    config::{Config, Mode},
    files::asset,
    live::{self, Disconnect},
};
use anyhow::Result;
use axum::{
    Json, Router,
    body::{Body, Bytes, HttpBody, to_bytes},
    extract::{
        Request, State, WebSocketUpgrade,
        ws::{CloseFrame, Message, WebSocket},
    },
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
    serve::ListenerExt,
};
use futures_util::StreamExt;
use serde_json::{Value, json};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
    sync::{Mutex, Semaphore, mpsc, oneshot},
};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

#[derive(Clone)]
struct CopyPayload(Value);

fn is_json(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.split(';').next())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
}

async fn json_payload(body: Body, cap: usize) -> std::result::Result<Value, Response> {
    let bytes = to_bytes(body, cap)
        .await
        .map_err(|_| error(413, "Request too large."))?;
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(payload) if payload.is_object() || payload.is_array() => Ok(payload),
        _ => Err(error(400, "Invalid JSON.")),
    }
}

#[derive(Clone)]
struct Server {
    config: Config,
    routes: Arc<Vec<Route>>,
    app: App,
    passwords: Arc<Semaphore>,
    exports: Arc<Semaphore>,
    imports: Arc<Semaphore>,
    streams: Arc<Semaphore>,
    systems: Arc<crate::systems::Service>,
    themes: Arc<crate::theme::Service>,
    thumbnails: Arc<crate::thumbnails::Service>,
    tables: Arc<Mutex<Option<(Instant, bool)>>>,
}
pub async fn run(config: Config, app: App, routes: Vec<Route>) -> Result<()> {
    let server = Server {
        config: config.clone(),
        app,
        routes: Arc::new(routes),
        passwords: Arc::new(Semaphore::new(2)),
        exports: Arc::new(Semaphore::new(2)),
        imports: Arc::new(Semaphore::new(1)),
        streams: Arc::new(Semaphore::new(8)),
        systems: Arc::default(),
        themes: Arc::default(),
        thumbnails: Arc::default(),
        tables: Arc::default(),
    };
    let mut router = Router::new();
    if config.mode == Mode::Game {
        router = router.route("/ws", get(upgrade));
    }
    let router = router.fallback(handle).with_state(server);
    let listener = tokio::net::TcpListener::bind((config.host.as_str(), config.port)).await?;
    let label = if config.mode == Mode::Game {
        "The Devil's Toys is ready"
    } else {
        "The Devil's Tables is ready"
    };
    config.log(
        "info",
        label,
        json!({"port":listener.local_addr()?.port(),"dataDir":config.data_dir(),
            "diceEngine":(config.mode==Mode::Game).then_some("native")}),
    );
    // Match Node's HTTP defaults. A streamed body can become ready just
    // after its headers or a short WebSocket message. Avoid holding that
    // second write until the peer's delayed acknowledgement arrives.
    let listener = listener.tap_io(|stream| {
        let _ = stream.set_nodelay(true);
    });
    // Stop accepting requests immediately. A paused upload or download must
    // not block a service stop indefinitely. Allow short requests to finish
    // before the caller drops the network runtime and joins the DB worker.
    let (stopping, drain) = oneshot::channel();
    let serve = axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            shutdown().await;
            let _ = stopping.send(());
        })
        .into_future();
    tokio::pin!(serve);
    tokio::select! {
        result = &mut serve => result?,
        Ok(()) = drain => {
            match tokio::time::timeout(Duration::from_secs(5), serve).await {
                Ok(result) => result?,
                Err(_) => config.log("warn", "Closing outstanding connections during shutdown", json!({})),
            }
        }
    }
    Ok(())
}
async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! {_=term.recv()=>(),_=tokio::signal::ctrl_c()=>()}
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
async fn handle(State(server): State<Server>, req: Request) -> Response {
    let head = req.method() == Method::HEAD;
    let game = server.config.mode == Mode::Game;
    let api = game
        && req
            .uri()
            .path()
            .get(..5)
            .is_some_and(|base| base.eq_ignore_ascii_case("/api/"));
    let bearer = api && cli_keys::bearer(req.headers());
    let no_store = bearer
        || (api
            && req
                .uri()
                .path()
                .get(..cli_keys::PATH.len())
                .is_some_and(|p| p.eq_ignore_ascii_case(cli_keys::PATH)));
    let mut response = match server.authorized(req, bearer).await {
        Ok(res) => res,
        Err(err) => {
            server
                .config
                .log("error", "Request failed", json!({"error":err.to_string()}));
            error(500, "The server could not complete that request.")
        }
    };
    if no_store {
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        );
    }
    if response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|v| v == "application/json")
    {
        response.headers_mut().insert(
            header::CONTENT_TYPE,
            header::HeaderValue::from_static("application/json; charset=utf-8"),
        );
    }
    if head {
        if !response.headers().contains_key(header::CONTENT_LENGTH)
            && !matches!(
                response.status(),
                StatusCode::NO_CONTENT | StatusCode::NOT_MODIFIED
            )
            && let Some(len) = response.body().size_hint().exact()
        {
            response
                .headers_mut()
                .insert(header::CONTENT_LENGTH, len.into());
        }
        *response.body_mut() = Body::empty();
    }
    response
}

fn decode(s: &str) -> Option<String> {
    percent_encoding::percent_decode_str(s)
        .decode_utf8()
        .ok()
        .map(|s| s.into_owned())
}
fn match_path(pattern: &str, path: &str) -> Option<Value> {
    let mut actual = path.trim_end_matches('/').split('/');
    let mut params = json!({});
    for part in pattern.split('/') {
        let input = actual.next()?;
        if let Some(name) = part.strip_prefix(':') {
            if input.is_empty() {
                return None;
            }
            params[name] = json!(decode(input)?);
        } else if !part.eq_ignore_ascii_case(input) {
            return None;
        }
    }
    if actual.next().is_some() {
        return None;
    }
    Some(params)
}
fn route_path(path: &str) -> Option<String> {
    if !path.starts_with("/api/player-preview/") {
        return None;
    }
    let mut parts = path.splitn(6, '/');
    let room = parts.nth(3)?;
    let who = parts.next()?;
    let rest = parts.next()?;
    if room.is_empty()
        || who.is_empty()
        || !room.bytes().all(|c| c.is_ascii_digit())
        || who != "generic" && !who.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    Some(format!("/api/{rest}"))
}
fn query(raw: &str) -> Value {
    let mut fields = json!({});
    for (name, value) in url::form_urlencoded::parse(raw.as_bytes()).take(1000) {
        crate::multipart::add_field(&mut fields, &name, value.into_owned());
    }
    fields
}
fn static_file(config: &Config, path: &str, headers: &HeaderMap) -> Result<Response> {
    let name = decode(path).unwrap_or_default();
    let root = config.mode.client();
    let target = format!("{root}/{}", name.trim_start_matches('/'));
    let (name, body) = if let Some(body) = asset(&target) {
        (target, body)
    } else {
        let index = format!("{root}/index.html");
        let Some(body) = asset(&index) else {
            return Ok(error(
                404,
                "Build the client assets before compiling this executable.",
            ));
        };
        (index, body)
    };
    let mut mime = mime_guess::from_path(name)
        .first_or_octet_stream()
        .to_string();
    if mime.starts_with("text/") {
        mime.push_str("; charset=utf-8");
    }
    let output = Output::empty(200)
        .header("content-type", mime)
        .header("cache-control", "public, max-age=0");
    representation::bytes(output, Bytes::from_static(body), headers, true)
}

fn invalid_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    path.contains('%')
        && (path.match_indices('%').any(|(i, _)| {
            bytes
                .get(i + 1..i + 3)
                .is_none_or(|hex| !hex.iter().all(u8::is_ascii_hexdigit))
        }) || percent_encoding::percent_decode_str(path)
            .decode_utf8()
            .is_err())
}

// Reply to ordinary rejected uploads cleanly even if the client is still
// writing the last chunk. Never parse or spool unauthorised data.
async fn refuse_upload(request: Request, status: u16, message: &'static str) -> Response {
    drain(request).await;
    error(status, message)
}
async fn drain(request: Request) {
    crate::multipart::drain(request.into_body().into_data_stream()).await;
}
impl Server {
    async fn account(&self, token: &str) -> Result<Option<auth::Account>> {
        if token.is_empty() {
            return Ok(None);
        }
        // Look up the live session on the service connection. This never
        // caches a grant, and avoids opening a fresh SQLite handle per tab.
        let (send, result) = oneshot::channel();
        self.app
            .tx
            .send(Task::Account(token.to_owned(), send))
            .await
            .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
        result.await?
    }
    async fn editor(&self, token: &str) -> Result<Response> {
        let Some(user) = self.account(token).await? else {
            return Ok(error(401, "Sign in required."));
        };
        if user.role == devils_contracts::AccountRole::Player {
            return Ok(error(403, "Only a GM can manage table sets."));
        }
        let env = &self.config.settings;
        let url = env["DEVILS_TABLES_URL"].as_str().unwrap_or_default();
        let port = env["DEVILS_TABLES_PORT"]
            .as_str()
            .unwrap_or("4100")
            .parse::<u16>()?;
        // A public editor URL may be behind a proxy and must never become
        // a server-side request target. Compose has a fixed service alias.
        let (probe, command) = if env["DEVILS_TABLES_COMPOSE"] == "1" {
            ("tables", "docker compose up -d tables")
        } else {
            let command = match env["DEVILS_TABLES_LAUNCHER"].as_str() {
                Some("npm") => "npm run start:tables",
                Some("sh") => "./run-rust.sh tables",
                Some("powershell") => r".\run-rust.ps1 tables",
                _ => "devils-toys tables",
            };
            ("127.0.0.1", command)
        };
        let mut state = self.tables.lock().await;
        let running = if let Some((time, ok)) = *state
            && time.elapsed() < Duration::from_secs(2)
        {
            ok
        } else {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_millis(500))
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .build()?;
            let ok = client
                .get(format!("http://{probe}:{port}/api/status"))
                .send()
                .await
                .is_ok_and(|r| r.status().is_success());
            *state = Some((Instant::now(), ok));
            ok
        };
        Ok(
            // Never expose the operator's filesystem path to a room GM.
            Json(json!({"url":url,"port":port,"running":running,"command":command,
                "explicitDataDir": self.config.explicit_data_dir && env["DEVILS_TABLES_COMPOSE"] != "1"}))
                .into_response(),
        )
    }
    async fn authorized(&self, mut request: Request, bearer: bool) -> Result<Response> {
        if !bearer {
            return self.respond(request, None).await;
        }
        let path = request.uri().path()["/api".len()..].to_owned();
        let method = request.method().clone();
        // Both rooms must be known before recording use of a copy operation.
        // Parse the bounded JSON once and pass exactly that value to dispatch.
        let mut destination = None;
        if cli_keys::copy_request(method.as_str(), &path) && is_json(request.headers()) {
            let body = match json_payload(std::mem::take(request.body_mut()), 1 << 20).await {
                Ok(value) => value,
                Err(response) => return Ok(response),
            };
            destination = body["roomId"].as_i64();
            request.extensions_mut().insert(CopyPayload(body));
        }
        let access = cli_keys::authenticate(
            &self.config,
            request.headers(),
            method.as_str(),
            &path,
            destination,
        )
        .await?;
        request.headers_mut().remove(header::AUTHORIZATION);
        match access {
            Access::Paused(grant, message) => {
                grant.audit(&self.config, method.as_str(), &path, 503);
                drain(request).await;
                Ok(crate::maintenance::unavailable(&message))
            }
            Access::Deny(status, reason) => Ok(refuse_upload(request, status, reason).await),
            Access::Allow(grant, account) => {
                let result = self.respond(request, Some((grant, account))).await;
                grant.audit(
                    &self.config,
                    method.as_str(),
                    &path,
                    result.as_ref().map_or(500, |r| r.status().as_u16()),
                );
                result
            }
        }
    }
    async fn respond(
        &self,
        mut request: Request,
        cli: Option<(Grant, auth::Account)>,
    ) -> Result<Response> {
        let path = request.uri().path().to_owned();
        let method = if request.method() == Method::HEAD {
            "GET"
        } else {
            request.method().as_str()
        }
        .to_string();
        // CLI keys are gated after live authentication and before the
        // last-used timestamp. Cookies share this check across both hosts.
        if cli.is_none()
            && path
                .get(..4)
                .is_some_and(|v| v.eq_ignore_ascii_case("/api"))
            && (path.len() == 4 || path.as_bytes()[4] == b'/')
            && !crate::maintenance::public(&method, &path)
        {
            let session = auth::session(request.headers()).unwrap_or_default();
            let (tx, rx) = oneshot::channel();
            self.app
                .tx
                .send(Task::Admission(session, tx))
                .await
                .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
            if let Some(message) = rx.await?? {
                drain(request).await;
                return Ok(crate::maintenance::unavailable(&message));
            }
        }
        let preview = if self.config.mode == Mode::Game {
            route_path(&path)
        } else {
            None
        };
        if invalid_path(&path) {
            return Ok(error(400, "Invalid URL encoding."));
        }
        if method == "OPTIONS" {
            if preview.is_some() {
                return Ok(error(
                    403,
                    "Player preview is read-only. Changes must be made from the GM tab.",
                ));
            }
            return options::reply(self, &path, request.headers()).await;
        }
        let lookup = preview.as_deref().unwrap_or(&path);
        let Some((route, params)) = self
            .routes
            .iter()
            .filter(|r| r.method == method)
            .find_map(|r| match_path(&r.path, lookup).map(|p| (r, p)))
        else {
            if preview.is_some() {
                return Ok(error(403, "Player preview is limited to this room."));
            }
            if method == "GET" {
                return static_file(&self.config, &path, request.headers());
            }
            return Ok(error(404, "Not found."));
        };
        let url = request.uri().to_string();
        let fields = query(request.uri().query().unwrap_or(""));
        let headers = request.headers().clone();
        let session = auth::session(&headers).unwrap_or_default();
        let content = headers
            .get(header::CONTENT_TYPE)
            .and_then(|h| h.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        let mut data = json!({"resource":route.path,"preview":preview.is_some(),"method":method,"path":path,"url":url,"params":params,"query":fields,"session":session});
        if let Some((grant, _)) = &cli {
            data["cliGrant"] = json!(grant);
        }
        if route.path.starts_with(cli_keys::PATH) {
            data["cliBrowser"] = cli_keys::browser(&headers);
        }
        if let Some(value) = headers.get("x-creation-revision") {
            data["creationRevision"] = json!(value.to_str().unwrap_or_default());
        }
        let mut file = None;
        let _stream;
        if content.starts_with("multipart/form-data")
            && let Some(spec) = route.upload.as_ref()
        {
            if preview.is_some() {
                return Ok(refuse_upload(
                    request,
                    403,
                    "Player preview is read-only. Changes must be made from the GM tab.",
                )
                .await);
            }
            let account = match &cli {
                Some((_, account)) => Some(account.clone()),
                None => self.account(&session).await?,
            };
            let Some(account) = account else {
                return Ok(refuse_upload(request, 401, "Sign in required.").await);
            };
            if (route.path == "/api/admin/systems"
                || route.path == "/api/management/themes/preview")
                && !account.is_admin
            {
                return Ok(refuse_upload(request, 403, "Admin access required.").await);
            }
            _stream = self.streams.clone().acquire_owned().await?;
            match crate::multipart::receive(request, &self.config, spec, &mut data).await {
                Ok(value) => file = value,
                Err(code) => data["uploadError"] = json!(code),
            }
        } else if let Some(CopyPayload(body)) = request.extensions_mut().remove::<CopyPayload>() {
            data["body"] = body;
        } else if is_json(&headers) {
            let cap = if self.config.mode == Mode::Tables {
                8 << 20
            } else {
                1 << 20
            };
            data["body"] = match json_payload(request.into_body(), cap).await {
                Ok(body) => body,
                Err(response) => return Ok(response),
            };
        }
        if preview.is_none() {
            match route.path.as_str() {
                "/api/login" | "/api/setup" => {
                    let setup = route.path == "/api/setup";
                    let cfg = self.config.clone();
                    let slot = self.passwords.clone().acquire_owned().await?;
                    return tokio::task::spawn_blocking(move || {
                        let _slot = slot;
                        auth::authenticate(&cfg, setup, &data["body"])
                    })
                    .await?;
                }
                "/api/logout" => {
                    let (tx, rx) = oneshot::channel();
                    self.app
                        .tx
                        .send(Task::Logout(session, tx))
                        .await
                        .map_err(|_| anyhow::anyhow!("Server stopped"))?;
                    return rx.await?;
                }
                "/api/tables-app" => return self.editor(&session).await,
                _ => {}
            }
        }
        let permit = if route.path.ends_with("/campaign/export") {
            let Ok(permit) = self.exports.clone().try_acquire_owned() else {
                return Ok(error(503, "Campaign exports are busy. Please try again."));
            };
            Some(permit)
        } else {
            None
        };
        let mut output = if preview.is_none()
            && self.config.mode == Mode::Game
            && crate::game::campaign::worker(&route.path)
        {
            crate::game::campaign::request(
                &self.app,
                &self.config,
                self.imports.clone(),
                data,
                file,
            )
            .await?
        } else if preview.is_none()
            && self.config.mode == Mode::Game
            && matches!(
                route.path.as_str(),
                "/api/management/themes/preview" | "/api/management/themes/image"
            )
        {
            match self.account(&session).await? {
                None => return Ok(error(401, "Sign in required.")),
                Some(user) if !user.is_admin => {
                    return Ok(error(403, "Only admins can manage themes."));
                }
                _ => {}
            }
            self.themes.request(&self.app, data, file).await?
        } else if preview.is_none()
            && self.config.mode == Mode::Game
            && crate::identity::supports(&route.path)
        {
            crate::identity::request(&self.app, &self.passwords, data).await?
        } else if preview.is_none()
            && self.config.mode == Mode::Game
            && (route.path.starts_with("/api/admin/systems") || route.path == "/api/systems/schema")
        {
            self.systems
                .request(&self.config, &self.app, data, file)
                .await?
        } else {
            if route.method == "POST"
                && matches!(
                    route.path.as_str(),
                    "/api/rooms/:roomId/messages"
                        | "/api/rooms/:roomId/tables/roll"
                        | "/api/rooms/:roomId/rolls"
                        | "/api/rooms/:roomId/characters/:characterId/creation/roll"
                        | "/api/rooms/:roomId/characters/:characterId/check"
                        | "/api/rooms/:roomId/characters/:characterId/mercurial-effect"
                        | "/api/rooms/:roomId/characters/:characterId/cleric-spell"
                        | "/api/rooms/:roomId/characters/:characterId/cast-spell"
                        | "/api/rooms/:roomId/characters/:characterId/level-up"
                        | "/api/rooms/:roomId/characters/:characterId/level-up/hp-roll"
                        | "/api/rooms/:roomId/manual-build-preview"
                        | "/api/rooms/:roomId/characters/:characterId/weapon-attack"
                        | "/api/rooms/:roomId/thief-checks/:messageId/luck"
                        | "/api/rooms/:roomId/dcc-attacks/:messageId/:action"
                        | "/api/rooms/:roomId/encounters/:encounterId/roll-initiative"
                )
            {
                crate::game::submit(&self.app, data).await?
            } else if route.path.ends_with("/media/:mediaId/thumbnail") {
                let mut output = self.app.request(data.clone(), None).await?;
                if let Some(job) = output.thumbnail.take() {
                    let generated = self.thumbnails.ensure(&self.config.paths, job).await;
                    // Permissions and the version can change during the render.
                    output = self.app.request(data, None).await?;
                    if output.thumbnail.is_some() {
                        generated?;
                        return Ok(error(404, "Thumbnail not found."));
                    }
                }
                output
            } else {
                self.app.request(data, file).await?
            }
        };
        if let Some(snapshot) = output.snapshot.take() {
            let cfg = self.config.clone();
            let permit = permit.ok_or_else(|| anyhow::anyhow!("Missing export permit"))?;
            let (cancel, active) = oneshot::channel::<()>();
            let packed = tokio::task::spawn_blocking(move || {
                let result = snapshot.pack(&cfg, || cancel.is_closed());
                result.map(|archive| (archive, permit))
            })
            .await?;
            drop(active);
            let (zip, guard, permit) = match packed {
                Ok((Some((zip, dir)), permit)) => (zip, dir, permit),
                Ok((None, _)) => return Ok(error(404, "Room not found.")),
                Err(e)
                    if e.chain().any(|cause| {
                        cause
                            .downcast_ref::<std::io::Error>()
                            .is_some_and(|io| io.kind() == std::io::ErrorKind::StorageFull)
                    }) =>
                {
                    return Ok(error(507, crate::exports::SPACE_ERROR));
                }
                Err(e) => {
                    let mut out = crate::api::finish(Err(e))?;
                    let bytes = out.body.take().unwrap_or_default();
                    return response(out, Body::from(bytes));
                }
            };
            // The ZIP occupies space until the response completes or is dropped.
            return serve_file(File::from_std(zip), output, &headers, Some((guard, permit))).await;
        }
        if let Some(path) = output.file.take() {
            if !output.headers.contains_key("content-type") {
                output.headers.insert(
                    "content-type".into(),
                    mime_guess::from_path(&path)
                        .first_or_octet_stream()
                        .to_string(),
                );
            }
            if let Some(key) = path.strip_prefix("/app/") {
                let Some(bytes) = asset(key) else {
                    return Ok(error(404, "File not found."));
                };
                return representation::bytes(output, Bytes::from_static(bytes), &headers, true);
            }
            let file_path = self.config.paths.resolve(&path)?;
            let Ok(source) = File::open(file_path).await else {
                return Ok(error(404, "File not found."));
            };
            return serve_file(source, output, &headers, None).await;
        }
        let body = output
            .raw
            .take()
            .map(Bytes::from)
            .unwrap_or_else(|| Bytes::from(output.body.take().unwrap_or_default()));
        if method == "GET" && cli.is_none() && !route.path.starts_with(cli_keys::PATH) {
            return representation::bytes(output, body, &headers, false);
        }
        response(output, Body::from(body))
    }
}
fn response(out: Output, body: Body) -> Result<Response> {
    let mut response = Response::builder().status(out.status);
    for (k, v) in out.headers {
        response = response.header(k, v);
    }
    Ok(response.body(body)?)
}
fn range(value: &str, length: u64) -> Option<(u64, u64)> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    if length == 0 {
        return None;
    }
    let last = length - 1;
    if start.is_empty() {
        let length = length.min(end.parse::<u64>().ok()?);
        return (length > 0).then(|| (last + 1 - length, last));
    }
    let lo = start.parse::<u64>().ok()?;
    let hi = if end.is_empty() {
        last
    } else {
        last.min(end.parse().ok()?)
    };
    (lo <= hi).then_some((lo, hi))
}
async fn serve_file(
    mut file: File,
    mut output: Output,
    headers: &HeaderMap,
    guard: Option<(tempfile::TempDir, tokio::sync::OwnedSemaphorePermit)>,
) -> Result<Response> {
    let meta = file.metadata().await?;
    if !meta.is_file() {
        return Ok(error(404, "File not found."));
    }
    let len = meta.len();
    if representation::check_file(&mut output, headers, &meta) {
        return response(output, Body::empty());
    }
    let Some((lo, count)) = representation::select(&mut output, headers, len) else {
        return Ok(representation::unsatisfied(len));
    };
    if lo != 0 {
        file.seek(std::io::SeekFrom::Start(lo)).await?;
    }
    let stream = ReaderStream::with_capacity(file.take(count), 64 * 1024).map(move |item| {
        let _ = &guard;
        item
    });
    response(output, Body::from_stream(stream))
}

/// Kept from successful enqueue through upgrade and socket lifetime. Even a
/// cancelled handshake or full application mailbox must release the seat.
struct Subscription {
    app: App,
    id: Uuid,
}
impl Drop for Subscription {
    fn drop(&mut self) {
        if let Err(mpsc::error::TrySendError::Full(task)) =
            self.app.tx.try_send(Task::Close(self.id))
            && let Ok(runtime) = tokio::runtime::Handle::try_current()
        {
            let tx = self.app.tx.clone();
            runtime.spawn(async move {
                let _ = tx.send(task).await;
            });
        }
    }
}

async fn upgrade(
    State(server): State<Server>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let Some(session) = auth::session(&headers) else {
        return error(401, "Sign in required.");
    };
    let (sender, receive) = live::channel(128);
    let (tx, rx) = oneshot::channel();
    let id = Uuid::new_v4();
    let app = server.app;
    if app
        .tx
        .send(Task::Connect(id, session, sender, tx))
        .await
        .is_err()
    {
        return error(401, "Sign in required.");
    }
    let subscription = Subscription { app, id };
    if !matches!(rx.await, Ok(Ok(true))) {
        return error(401, "Sign in required.");
    }
    ws.max_message_size(64 * 1024)
        .on_upgrade(move |ws| socket(ws, subscription, receive))
}

async fn socket(mut ws: WebSocket, subscription: Subscription, events: live::Receiver) {
    // An upgrade owns a seat until it disconnects, even if a write stalls.
    // Give revocation priority over queued messages and a blocked socket.
    let (code, reason) = tokio::select! {
        biased;
        reason = events.stop => match reason {
            Ok(Disconnect::Revoked) => (4001, "Session revoked"),
            Ok(Disconnect::Lagged) => (1013, "Reconnect to refresh the room"),
            Err(_) => (1001, "Server stopping"),
        },
        _ = exchange(&mut ws, &subscription, events.frames) => return,
    };
    drop(subscription);
    let close = Message::Close(Some(CloseFrame {
        code,
        reason: reason.into(),
    }));
    let _ = tokio::time::timeout(Duration::from_secs(1), ws.send(close)).await;
}
async fn exchange(
    ws: &mut WebSocket,
    subscription: &Subscription,
    mut events: mpsc::Receiver<String>,
) {
    let app = &subscription.app;
    let id = subscription.id;
    let period = Duration::from_secs(25);
    let mut heartbeat = tokio::time::interval_at(tokio::time::Instant::now() + period, period);
    let mut waiting = false;
    loop {
        let outgoing = tokio::select! {
            _ = heartbeat.tick() => {
                if waiting || app.tx.send(Task::Check(id)).await.is_err() {
                    break;
                }
                waiting = true;
                Message::Ping(Bytes::new())
            },
            frame = events.recv() => {
                let Some(text) = frame else { break };
                Message::Text(text.into())
            },
            message = ws.recv() => {
                let data = match message {
                    Some(Ok(Message::Text(text))) => serde_json::from_str(text.as_str()),
                    Some(Ok(Message::Binary(bytes))) => serde_json::from_slice(&bytes),
                    Some(Ok(Message::Pong(_))) => {
                        waiting = false;
                        continue;
                    },
                    Some(Ok(Message::Ping(_))) => continue,
                    _ => break,
                };
                if let Ok(value) = data && app.tx.send(Task::Message(id, value)).await.is_err() {
                    break;
                }
                continue;
            }
        };
        if !matches!(
            tokio::time::timeout(period, ws.send(outgoing)).await,
            Ok(Ok(()))
        ) {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn cancelled_socket_releases_an_occupied_mailbox() {
        let (tx, mut rx) = mpsc::channel(1);
        let id = Uuid::new_v4();
        tx.try_send(Task::Check(id)).unwrap();
        drop(Subscription {
            app: App { tx },
            id,
        });
        assert!(matches!(rx.recv().await, Some(Task::Check(_))));
        assert!(
            matches!(tokio::time::timeout(Duration::from_secs(1),rx.recv()).await,Ok(Some(Task::Close(uid))) if uid==id)
        );
    }
    #[test]
    fn single_ranges() {
        assert_eq!(range("bytes=-4", 9), Some((5, 8)));
        assert_eq!(range("bytes=4-12", 9), Some((4, 8)));
        assert_eq!(range("bytes=8-", 9), Some((8, 8)));
        assert_eq!(range("bytes=13-", 9), None);
        assert_eq!(range("bytes=0-", 0), None);
    }
    #[test]
    fn route_and_scope() {
        assert_eq!(
            match_path("/api/rooms/:id", "/api/rooms/%C3%A9").unwrap()["id"],
            "é"
        );
        assert!(match_path("/api/rooms/:id", "/api/rooms/1/private").is_none());
        assert_eq!(
            route_path("/api/player-preview/42/generic/rooms/42").as_deref(),
            Some("/api/rooms/42")
        );
        assert!(route_path("/api/player-preview/42/bypass/rooms/42").is_none());
    }
}
