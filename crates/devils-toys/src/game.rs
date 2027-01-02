//! Dispatch authenticated game operations on the same thread as SQLite and
//! the WebSocket hub. Scoped previews have a separate effective account and
//! can only read a single room. The real session is never changed to a player.
pub(crate) mod audio;
mod calendar;
pub(crate) mod campaign;
mod characters;
pub(crate) use characters::check_reservation_upgrade;
mod chat;
mod dice;
use devils_contracts::{Outgoing, ServerEvent};
pub(crate) use dice::{Pending, submit};
mod composition;
mod core;
pub(crate) use core::matching::{Alarm, PendingRolls, auto_keep};
mod dcc;
mod encounters;
mod group;
mod guide;
pub(crate) mod input;
mod items;
pub(crate) mod library;
mod links;
mod management;
mod maps;
mod media;
mod npcs;
mod playlists;
mod portraits;
mod preview;
mod rolls;
mod rooms;
mod roster;
mod tables;
mod tags;
mod wiki;
pub(crate) use roster::members;

use crate::{
    api::{self, Request, bad, missing, reject},
    app::Engine,
    app::Output,
    auth::{self, Account},
    random,
    registry::{Registry, System},
};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::ops::Deref;

fn chat_frame(message: &Value) -> Value {
    json!(Outgoing::Message { message })
}

pub fn supports(data: &Value) -> bool {
    let path = data["resource"].as_str().unwrap_or_default();
    let method = data["method"].as_str().unwrap_or_default();
    matches!(
        path,
        "/api/me"
            | "/api/management/maintenance"
            | "/api/rooms/:roomId/private-rolls/clear-preview"
            | crate::cli_keys::PATH
            | "/api/account/cli-keys/:id"
            | crate::cli_keys::CURRENT
            | "/api/rooms/:roomId/rules"
            | "/api/rooms/:roomId/system-configuration"
            | "/api/me/dice"
            | "/api/rooms/:roomId/dice"
            | "/api/rooms/:roomId/messages"
            | "/api/rooms/:roomId/private-rolls"
            | "/api/management/themes"
            | "/api/management/themes/:id"
            | "/api/rooms/:roomId/characters/:characterId/portrait"
            | "/api/rooms/:roomId/group/:kind/:rowId/image"
            | "/api/rooms/:roomId/playlists"
            | "/api/rooms/:roomId/playlists/:playlistId"
            | "/api/rooms/:roomId/audio"
            | "/api/rooms/:roomId/audio/playback"
            | "/api/rooms/:roomId/audio/:mediaId"
            | "/api/rooms/:roomId/audio/:mediaId/tags"
            | "/api/rooms/:roomId/tags"
            | "/api/rooms/:roomId/tags/:subject/:subjectId"
            | "/api/help"
            | "/api/help/images/:name"
            | "/api/project/:document"
            | "/api/theme-assets/:hash"
    ) || data["preview"] == true && matches!(path, "/api/status" | "/api/rooms/:roomId/invitations")
        || campaign::supports(path)
        || core::supports(path)
        || dcc::supports(path)
        || encounters::supports(path)
        || npcs::supports(path)
        || group::supports(path)
        || items::supports(path)
        || characters::supports(data)
        || rolls::supports(data)
        || tables::supports(path)
        || wiki::supports(path)
        || media::supports(path)
        || management::supports(path)
        || rooms::supports(method, path)
}
pub fn handle(engine: &Engine, registry: &mut Registry, data: &Value) -> Result<Output> {
    let r = Request {
        config: &engine.config,
        db: &engine.db,
        data,
    };
    api::finish((|| {
        if r.method() != "GET" {
            crate::maintenance::recheck(&r)?;
        }
        let preview = preview::authorize(&r)?;
        let user = match &preview {
            Some(p) => p.player.clone(),
            None => r.account()?,
        };
        let mut game = Game {
            r,
            engine,
            registry,
            user,
            preview,
        };
        let output = match api::finish(game.dispatch()) {
            Err(e) if e.is::<Pending>() => Output {
                throw: Some(Box::new(e.downcast::<Pending>()?)),
                ..Default::default()
            },
            other => other?,
        };
        if let Some(scope) = &game.preview {
            scope.rewrite(output)
        } else {
            Ok(output)
        }
    })())
}
struct Game<'a> {
    r: Request<'a>,
    engine: &'a Engine,
    registry: &'a mut Registry,
    user: Account,
    preview: Option<preview::Scope>,
}
impl<'a> Deref for Game<'a> {
    type Target = Request<'a>;
    fn deref(&self) -> &Self::Target {
        &self.r
    }
}
impl Game<'_> {
    fn dispatch(&mut self) -> Result<Output> {
        match self.resource() {
            "/api/management/maintenance" => crate::maintenance::change(&self.r),
            crate::cli_keys::PATH | "/api/account/cli-keys/:id" | crate::cli_keys::CURRENT => {
                crate::cli_keys::handle(&self.r, &self.user)
            }
            "/api/management/themes" | "/api/management/themes/:id" => {
                let result = crate::theme::change(&self.r, self.registry)?;
                self.send("everyone", 0, json!(ServerEvent::ThemesUpdated));
                Ok(result)
            }
            "/api/me" => Ok(Output::ok(json!({"account":self.user}))),
            "/api/status" | "/api/theme-assets/:hash" => {
                crate::editor::handle(self.r.config, self.r.db, self.registry, self.r.data)
            }
            "/api/help" | "/api/help/images/:name" | "/api/project/:document" => {
                guide::handle(self)
            }
            "/api/rooms/:roomId/invitations" => {
                Err(reject(403, "Only the room GM can manage invitations."))
            }
            "/api/rooms/:roomId/tags" | "/api/rooms/:roomId/tags/:subject/:subjectId" => {
                tags::handle(self)
            }
            "/api/rooms/:roomId/playlists" | "/api/rooms/:roomId/playlists/:playlistId" => {
                playlists::handle(self)
            }
            "/api/rooms/:roomId/audio"
            | "/api/rooms/:roomId/audio/playback"
            | "/api/rooms/:roomId/audio/:mediaId" => audio::handle(self),
            "/api/rooms/:roomId/audio/:mediaId/tags" => playlists::tags(self),
            "/api/rooms/:roomId/characters/:characterId/portrait"
            | "/api/rooms/:roomId/group/:kind/:rowId/image" => portraits::handle(self),
            "/api/rooms/:roomId/rules" => library::handle(self),
            "/api/rooms/:roomId/system-configuration" => composition::handle(self),
            "/api/rooms/:roomId/messages"
            | "/api/rooms/:roomId/private-rolls"
            | "/api/rooms/:roomId/private-rolls/clear-preview" => chat::handle(self),
            "/api/me/dice" | "/api/rooms/:roomId/dice" => dice::handle(self),
            _ if characters::supports(self.data) => characters::handle(self),
            _ if rolls::supports(self.data) => rolls::handle(self),
            path if campaign::supports(path) => campaign::handle(self),
            path if core::supports(path) => core::handle(self),
            path if dcc::supports(path) => dcc::handle(self),
            path if encounters::supports(path) => encounters::handle(self),
            path if npcs::supports(path) => npcs::handle(self),
            path if group::supports(path) => group::handle(self),
            path if items::supports(path) => items::handle(self),
            path if tables::supports(path) => tables::handle(self),
            path if wiki::supports(path) => wiki::handle(self),
            path if media::supports(path) => media::handle(self),
            path if management::supports(path) => management::handle(self),
            _ => rooms::handle(self),
        }
    }
    fn room(&self) -> i64 {
        self.id("roomId")
    }
    fn id(&self, key: &str) -> i64 {
        self.param(key).parse().unwrap_or_default()
    }
    fn role(&self, room: i64) -> Result<Option<String>> {
        if let Some(preview) = &self.preview {
            return Ok((preview.room == room).then(|| "player".to_owned()));
        }
        auth::role(self.db, self.user.id, room, self.session())
    }
    // Routes using roomAccessRole include configuration access for an
    // unseated admin. Live room actions instead require role()/member().
    fn access(&self, room: i64) -> Result<Option<String>> {
        let seat = self.role(room)?;
        if seat.is_none() && self.user.is_admin && self.can_configure(room)? {
            return Ok(Some("gm".into()));
        }
        Ok(seat)
    }
    fn access_room(&self) -> Result<String> {
        self.access(self.room())?
            .ok_or_else(|| missing("Room not found."))
    }
    fn member(&self) -> Result<String> {
        self.role(self.room())?
            .ok_or_else(|| missing("Room not found."))
    }
    fn can_configure(&self, room: i64) -> Result<bool> {
        if self.preview.is_some() {
            return Ok(false);
        }
        auth::can_configure(self.db, &self.user, room, self.session())
    }
    fn feature(&mut self, room: i64, name: devils_contracts::SystemRuleFeature) -> Result<bool> {
        let Some(system) = self
            .db
            .query_row("SELECT system FROM rooms WHERE id=?", [room], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
        else {
            return Ok(false);
        };
        let rules = self
            .registry
            .systems(&self.r)?
            .iter()
            .find(|s| s.id == system)
            .map(|s| s.rules.as_slice())
            .unwrap_or_default();
        let mut matching = rules.iter().filter(|rule| rule.feature == name).peekable();
        if matching.peek().is_none() {
            return Ok(name.when_undeclared());
        }
        let state = rooms::effective(self.r.db, room, rules)?;
        Ok(matching.any(|rule| state[&rule.id] == true))
    }
    fn definition(&mut self, id: &str) -> Result<std::sync::Arc<Value>> {
        self.systems()?
            .iter()
            .find(|s| s.id == id)
            .map(|s| s.definition.clone())
            .ok_or_else(|| missing("System not found."))
    }
    fn room_definition(&mut self) -> Result<std::sync::Arc<Value>> {
        let system: String =
            self.db
                .query_row("SELECT system FROM rooms WHERE id=?", [self.room()], |r| {
                    r.get(0)
                })?;
        self.definition(&system)
    }
    fn systems(&mut self) -> Result<&[System]> {
        self.registry.systems(&self.r)
    }
    fn send_to(&self, account: i64, room: i64, event: Value) {
        self.engine
            .events
            .borrow_mut()
            .push(json!({"target":"account","roomId":room,"accountId":account,"event":event}));
    }
    fn send(&self, target: &str, room: i64, event: Value) {
        self.engine
            .events
            .borrow_mut()
            .push(json!({"target":target,"roomId":room,"event":event}));
    }
}
