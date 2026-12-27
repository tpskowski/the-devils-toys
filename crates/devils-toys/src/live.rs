//! A room socket is either seated or watching. The audience is checked again
//! on delivery, using the recipient's session (including per-tab elevation).
use crate::{
    app::Engine,
    auth::{Account, can_configure, lookup, role},
};
use anyhow::{Context, Result};
use devils_contracts::{ClientCommand, Outgoing, PresenceMember, RoomRole, ScenePing, ServerEvent};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use tokio::sync::{mpsc, oneshot};
use uuid::Uuid;

/// The terminal signal must not compete for space with outbound frames.
/// A full queue means the client has missed updates and must resynchronize.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disconnect {
    Revoked,
    Lagged,
}
pub struct Sender {
    frames: mpsc::Sender<String>,
    stop: Option<oneshot::Sender<Disconnect>>,
}
pub struct Receiver {
    pub frames: mpsc::Receiver<String>,
    pub stop: oneshot::Receiver<Disconnect>,
}
pub fn channel(capacity: usize) -> (Sender, Receiver) {
    let (frames, rx) = mpsc::channel(capacity);
    let (tx, stop) = oneshot::channel();
    (
        Sender {
            frames,
            stop: Some(tx),
        },
        Receiver { frames: rx, stop },
    )
}
impl Sender {
    fn closed(&self) -> bool {
        self.stop.as_ref().is_none_or(oneshot::Sender::is_closed)
    }
    fn disconnect(&mut self, reason: Disconnect) {
        if let Some(tx) = self.stop.take() {
            let _ = tx.send(reason);
        }
    }
}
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
    maintenance_message: Option<String>,
}
impl Peer {
    fn send(&mut self, event: &Value) {
        if !self.tx.closed() && self.tx.frames.try_send(event.to_string()).is_err() {
            self.tx.disconnect(Disconnect::Lagged);
        }
    }
    fn notify_maintenance(&mut self, state: &devils_contracts::MaintenanceState) {
        self.maintenance_message = state.enabled.then(|| state.message.clone());
        self.send(&json!(ServerEvent::Maintenance {
            state: state.clone(),
            code: state.enabled.then(|| "MAINTENANCE".into())
        }));
    }
    fn revoke(&mut self) {
        self.tx.disconnect(Disconnect::Revoked);
    }
    fn valid(&mut self, db: &Connection) -> Result<bool> {
        if self.tx.closed() {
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
        self.send(&json!(ServerEvent::RoomAccessRemoved { room_id: room }));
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
                && !peer.tx.closed()
            {
                map.entry(room).or_insert_with(Vec::new).push(peer.user.id);
            }
        }
        map
    }
    fn seated(&self, room: i64, user: i64) -> bool {
        self.clients
            .values()
            .any(|c| !c.tx.closed() && c.state == State::Joined(room) && c.user.id == user)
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
            maintenance_message: None,
        };
        client.send(&json!(ServerEvent::Ready));
        let state = crate::maintenance::read(db)?;
        if state.enabled {
            client.notify_maintenance(&state);
        }
        self.clients.insert(id, client);
        Ok(true)
    }
    pub fn maintenance(&mut self, db: &Connection) -> Result<()> {
        if self.clients.is_empty() {
            return Ok(());
        }
        let current = crate::maintenance::read(db)?;
        let next = current.enabled.then_some(current.message.as_str());
        for peer in self.clients.values_mut() {
            if peer.maintenance_message.as_deref() != next && peer.valid(db)? {
                peer.notify_maintenance(&current);
            }
        }
        Ok(())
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
        *engine.online.borrow_mut() = self.online();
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
        let roster = Vec::<PresenceMember>::deserialize(members)?;
        let players = roster
            .iter()
            .filter(|m| m.role == RoomRole::Player)
            .cloned()
            .collect();
        let for_player = json!(ServerEvent::Presence {
            role: RoomRole::Player,
            members: players
        });
        let for_gm = json!(ServerEvent::Presence {
            role: RoomRole::Gm,
            members: roster
        });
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
        let message = json!({"id":self.notice,"roomId":room,"accountId":id,"username":name,"displayName":display,"kind":"system","body":body,"createdAt":at});
        let event = json!(Outgoing::PresenceNotice { message: &message });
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
        if !client.valid(&engine.db)? {
            return Ok(());
        }
        if !client.user.is_admin {
            let state = crate::maintenance::read(&engine.db)?;
            if state.enabled {
                client.notify_maintenance(&state);
                return Ok(());
            }
        }
        let Ok(command) = serde_json::from_value::<ClientCommand>(input) else {
            return Ok(());
        };
        let user = client.user.clone();
        let room = match command {
            ClientCommand::Join { room_id } => room_id,
            ClientCommand::Watch { room_id } => {
                if !matches!(client.state, State::Joined(_))
                    && can_configure(&engine.db, &user, room_id, &client.session)?
                {
                    client.state = State::Watching(room_id);
                }
                return Ok(());
            }
            ClientCommand::ScenePing { x, y } => {
                let State::Joined(room) = client.state else {
                    return Ok(());
                };
                if !(0.0..=1.0).contains(&x)
                    || !(0.0..=1.0).contains(&y)
                    || client.seat(&engine.db, room)?.is_none()
                {
                    return Ok(());
                }
                self.ping += 1;
                let members = self.members(engine, registry, room)?;
                let display = Self::display(&members, user.id, &user.username);
                let ping = ScenePing {
                    id: self.ping,
                    x,
                    y,
                    username: user.username,
                    display_name: display,
                };
                return self.publish(
                    &engine.db,
                    &json!({"target":"room","roomId":room,"event":ServerEvent::ScenePing{ping}}),
                );
            }
        };
        let previous = client.state;
        {
            let db = &engine.db;
            if matches!(previous, State::Watching(_)) {
                return Ok(());
            }
            if client.seat(db, room)?.is_none() {
                client.send(&json!(ServerEvent::RoomAccessRemoved { room_id: room }));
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

            let db = &engine.db;
            if !self.seated(old, user.id) {
                self.notice(db, old, (user.id, &user.username), false, &members)?;
            }
            self.presence(db, old, &members)?;
        }
        let members = self.members(engine, registry, room)?;

        let db = &engine.db;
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
        self.presence(&engine.db, room, &members)?;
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

        let db = &engine.db;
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
                "access" => client.send(&json!(ServerEvent::RoomUpdated)),
                "private-clear" => {
                    // The internal map is never sent on the wire. Use the
                    // current socket session, including temporary GM access.
                    let cursor = if seat == "gm" {
                        &event["gm"]
                    } else {
                        &event["recipients"][client.user.id.to_string()]
                    };
                    if let Some(through_id) = cursor.as_i64().filter(|id| *id > 0) {
                        client.send(&json!(ServerEvent::PrivateRollsCleared { through_id }));
                    }
                }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn tab() -> (Peer, Receiver) {
        let (tx, events) = channel(1);
        let peer = Peer {
            session: "example".into(),
            user: Account {
                id: 1,
                username: "example".into(),
                is_admin: false,
                role: devils_contracts::AccountRole::Player,
            },
            state: State::Joined(1),
            tx,
            maintenance_message: None,
        };
        (peer, events)
    }

    #[test]
    fn a_full_queue_cannot_swallow_a_disconnect() {
        let (mut peer, mut events) = tab();
        peer.send(&json!("queued"));
        peer.send(&json!("overflow"));
        assert_eq!(events.stop.try_recv(), Ok(Disconnect::Lagged));
        assert!(events.frames.try_recv().is_ok());
        peer.send(&json!("late"));
        assert!(events.frames.try_recv().is_err());
    }

    #[test]
    fn revocation_is_independent_of_backlog() {
        let (mut peer, mut events) = tab();
        peer.send(&json!("queued"));
        peer.revoke();
        let mut hub = Hub::default();
        hub.clients.insert(Uuid::new_v4(), peer);
        assert_eq!(events.stop.try_recv(), Ok(Disconnect::Revoked));
        assert!(hub.online().is_empty());
        assert!(!hub.seated(1, 1));
    }
}
