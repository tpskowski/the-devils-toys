//! A room socket is either seated or watching. The audience is checked again
//! on delivery, using the recipient's session (including per-tab elevation).
use crate::{
    auth::{Account, can_configure, lookup, role},
    bridge::Engine,
};
use anyhow::{Context, Result};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use tokio::sync::mpsc;
use uuid::Uuid;

pub enum Frame {
    Text(String),
    Revoked,
}
pub type Sender = mpsc::Sender<Frame>;
#[derive(Clone, Copy, PartialEq)]
enum State {
    Idle,
    Joined(i64),
    Watching(i64),
}
struct Peer {
    session: String,
    user: Account,
    state: State,
    tx: Sender,
    revoked: bool,
}
impl Peer {
    fn send(&mut self, event: &Value) {
        if !self.revoked && self.tx.try_send(Frame::Text(event.to_string())).is_err() {
            self.revoke()
        }
    }
    fn revoke(&mut self) {
        if !self.revoked {
            self.revoked = true;
            let _ = self.tx.try_send(Frame::Revoked);
        }
    }
    fn valid(&mut self, db: &Connection) -> Result<bool> {
        if self.revoked {
            return Ok(false);
        }
        match lookup(db, &self.session)? {
            Some(user) if user.id == self.user.id => {
                self.user = user;
                Ok(true)
            }
            _ => {
                self.revoke();
                Ok(false)
            }
        }
    }
    fn seat(&self, db: &Connection, room: i64) -> Result<Option<String>> {
        role(db, self.user.id, room, &self.session)
    }
    fn remove(&mut self, room: i64) {
        self.send(&json!({"type":"room-access-removed","roomId":room}));
        self.state = State::Idle;
    }
}
#[derive(Default)]
pub struct Hub {
    clients: HashMap<Uuid, Peer>,
    notice: i64,
    ping: u64,
    departures: HashMap<(i64, i64), Uuid>,
}
pub struct Departure {
    pub id: Uuid,
    pub room: i64,
    pub account: i64,
    pub name: String,
}
impl Hub {
    pub fn online(&self) -> BTreeMap<i64, Vec<i64>> {
        let mut map = BTreeMap::new();
        for peer in self.clients.values() {
            if let State::Joined(room) = peer.state
                && !peer.revoked
            {
                map.entry(room).or_insert_with(Vec::new).push(peer.user.id);
            }
        }
        map
    }
    fn seated(&self, room: i64, user: i64) -> bool {
        self.clients
            .values()
            .any(|c| !c.revoked && c.state == State::Joined(room) && c.user.id == user)
    }
    pub fn connect(
        &mut self,
        db: &Connection,
        id: Uuid,
        session: String,
        tx: Sender,
    ) -> Result<bool> {
        let Some(user) = lookup(db, &session)? else {
            return Ok(false);
        };
        let mut client = Peer {
            session,
            user,
            state: State::Idle,
            tx,
            revoked: false,
        };
        client.send(&json!({"type":"ready"}));
        self.clients.insert(id, client);
        Ok(true)
    }
    pub fn check(&mut self, db: &Connection, id: Uuid) -> Result<()> {
        if let Some(client) = self.clients.get_mut(&id) {
            client.valid(db)?;
        }
        Ok(())
    }
    fn members(
        &self,
        engine: &Engine,
        registry: &crate::registry::Registry,
        room: i64,
    ) -> Result<Value> {
        engine.host.borrow_mut().online = self.online();
        crate::game::members(engine, registry, room, true)
    }
    fn display(members: &Value, user: i64, default: &str) -> String {
        members
            .as_array()
            .and_then(|rows| rows.iter().find(|m| m["accountId"] == user))
            .and_then(|m| m["displayName"].as_str())
            .unwrap_or(default)
            .to_owned()
    }
    fn presence(&mut self, db: &Connection, room: i64, members: &Value) -> Result<()> {
        let players = members
            .as_array()
            .context("Missing roster")?
            .iter()
            .filter(|m| m["role"] == "player")
            .collect::<Vec<_>>();
        let for_player = json!({"type":"presence","role":"player","members":players});
        let for_gm = json!({"type":"presence","role":"gm","members":members});
        for client in self.clients.values_mut() {
            if client.state != State::Joined(room) || !client.valid(db)? {
                continue;
            }
            match client.seat(db, room)?.as_deref() {
                Some("gm") => client.send(&for_gm),
                Some("player") => client.send(&for_player),
                _ => client.remove(room),
            }
        }
        Ok(())
    }
    fn notice(
        &mut self,
        db: &Connection,
        room: i64,
        who: (i64, &str),
        online: bool,
        members: &Value,
    ) -> Result<()> {
        let (id, name) = who;
        let display = Self::display(members, id, name);
        let body = format!(
            "{} {} the room.",
            display,
            if online { "joined" } else { "left" }
        );
        self.notice -= 1;
        let at = time::OffsetDateTime::now_utc().format(time::macros::format_description!(
            "[year]-[month]-[day] [hour]:[minute]:[second]"
        ))?;
        let event = json!({"type":"presence-notice","message":{"id":self.notice,"roomId":room,"accountId":id,"username":name,"displayName":display,"kind":"system","body":body,"createdAt":at}});
        for client in self.clients.values_mut() {
            if client.state == State::Joined(room)
                && client.user.id != id
                && client.valid(db)?
                && client.seat(db, room)?.as_deref() == Some("gm")
            {
                client.send(&event)
            }
        }
        Ok(())
    }
    pub fn on_message(
        &mut self,
        engine: &Engine,
        registry: &crate::registry::Registry,
        id: Uuid,
        input: Value,
    ) -> Result<()> {
        let Some(client) = self.clients.get_mut(&id) else {
            return Ok(());
        };
        let (user, action) = {
            let host = engine.host.borrow();
            let db = host.store.main()?;
            if !client.valid(db)? {
                return Ok(());
            }
            (client.user.clone(), input["type"].as_str().unwrap_or(""))
        };
        if action == "scene-ping" {
            let (State::Joined(room), Some(x), Some(y)) =
                (client.state, input["x"].as_f64(), input["y"].as_f64())
            else {
                return Ok(());
            };
            if !(0.0..=1.0).contains(&x)
                || !(0.0..=1.0).contains(&y)
                || client
                    .seat(engine.host.borrow().store.main()?, room)?
                    .is_none()
            {
                return Ok(());
            }
            self.ping += 1;
            let members = self.members(engine, registry, room)?;
            let display = Self::display(&members, user.id, &user.username);
            let ping =
                json!({"id":self.ping,"x":x,"y":y,"username":user.username,"displayName":display});
            return self.publish(
                engine.host.borrow().store.main()?,
                &json!({"target":"room","roomId":room,"event":{"type":"scene-ping","ping":ping}}),
            );
        }
        let Some(room) = input["roomId"].as_i64() else {
            return Ok(());
        };
        let previous = client.state;
        {
            let host = engine.host.borrow();
            let db = host.store.main()?;
            if action == "watch" {
                if !matches!(previous, State::Joined(_))
                    && can_configure(db, &user, room, &client.session)?
                {
                    client.state = State::Watching(room);
                }
                return Ok(());
            }
            if action != "join" || matches!(previous, State::Watching(_)) {
                return Ok(());
            }
            if client.seat(db, room)?.is_none() {
                client.send(&json!({"type":"room-access-removed","roomId":room}));
                return Ok(());
            }
            if previous == State::Joined(room) {
                return Ok(());
            }
        }
        let first = !self.seated(room, user.id);
        self.clients.get_mut(&id).context("Missing client")?.state = State::Joined(room);
        if let State::Joined(old) = previous {
            let members = self.members(engine, registry, old)?;
            let host = engine.host.borrow();
            let db = host.store.main()?;
            if !self.seated(old, user.id) {
                self.notice(db, old, (user.id, &user.username), false, &members)?;
            }
            self.presence(db, old, &members)?;
        }
        let members = self.members(engine, registry, room)?;
        let host = engine.host.borrow();
        let db = host.store.main()?;
        if self.departures.remove(&(room, user.id)).is_none() && first {
            self.notice(db, room, (user.id, &user.username), true, &members)?;
        }
        self.presence(db, room, &members)
    }
    pub fn close(
        &mut self,
        engine: &Engine,
        registry: &crate::registry::Registry,
        id: Uuid,
    ) -> Result<Option<Departure>> {
        let Some(client) = self.clients.remove(&id) else {
            return Ok(None);
        };
        let State::Joined(room) = client.state else {
            return Ok(None);
        };
        let user = client.user;
        let members = self.members(engine, registry, room)?;
        self.presence(engine.host.borrow().store.main()?, room, &members)?;
        if self.seated(room, user.id) {
            return Ok(None);
        }
        self.departures.insert((room, user.id), id);
        Ok(Some(Departure {
            id,
            room,
            account: user.id,
            name: user.username,
        }))
    }
    pub fn confirm(
        &mut self,
        engine: &Engine,
        registry: &crate::registry::Registry,
        item: Departure,
    ) -> Result<()> {
        let Departure {
            id,
            room,
            account,
            name,
        } = item;
        if self.departures.get(&(room, account)) != Some(&id) {
            return Ok(());
        }
        self.departures.remove(&(room, account));
        let members = self.members(engine, registry, room)?;
        let host = engine.host.borrow();
        let db = host.store.main()?;
        if !self.seated(room, account) && role(db, account, room, "")?.is_some() {
            self.notice(db, room, (account, &name), false, &members)?;
        }
        Ok(())
    }
    pub fn publish(&mut self, db: &Connection, delivery: &Value) -> Result<()> {
        let room = delivery["roomId"].as_i64().unwrap_or(0);
        let audience = delivery["target"].as_str().context("No event audience")?;
        let event = &delivery["event"];
        let recipient = delivery["accountId"].as_i64();
        if audience == "presence" {
            return self.presence(db, room, event);
        }
        for client in self.clients.values_mut() {
            match audience {
                "session" => {
                    if event == &client.session {
                        client.revoke()
                    }
                    continue;
                }
                "disconnect" => {
                    if recipient == Some(client.user.id) {
                        client.revoke()
                    }
                    continue;
                }
                "everyone" => {
                    if client.valid(db)? {
                        client.send(event)
                    }
                    continue;
                }
                _ => {}
            }
            if !matches!(client.state,State::Joined(r)|State::Watching(r) if r==room)
                || !client.valid(db)?
            {
                continue;
            }
            if client.state == State::Watching(room) {
                if !can_configure(db, &client.user, room, &client.session)? {
                    client.remove(room);
                    continue;
                }
                let update = if audience == "role" {
                    &event["gm"]
                } else {
                    event
                };
                if matches!(audience, "room" | "role")
                    && update["type"]
                        .as_str()
                        .is_some_and(|s| s.ends_with("-updated"))
                {
                    client.send(update)
                }
                continue;
            }
            let Some(seat) = client.seat(db, room)? else {
                client.remove(room);
                continue;
            };
            match audience {
                "access" => client.send(&json!({"type":"room-updated"})),
                "role" => client.send(&event[&seat]),
                "room" => client.send(event),
                "gm" | "player" if audience == seat => client.send(event),
                "account" if recipient == Some(client.user.id) => client.send(event),
                _ => {}
            }
        }
        if audience == "access" {
            self.presence(db, room, event)?;
        }
        Ok(())
    }
}
