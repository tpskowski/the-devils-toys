//! Bearer authorization is an explicit allowlist. Ordinary route permissions
//! still apply. Keep these patterns in sync with server/src/cli-keys.ts.
use crate::auth::{self, Account};
use anyhow::Result;
use devils_contracts::AccountRole;
use regex::{Regex, RegexSet};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

pub const DENIED: &str = "CLI keys cannot access this operation.";
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

static GENERAL: LazyLock<[(&str, Regex); 4]> = LazyLock::new(|| {
    [
        ("GET",r"^/(?:me|status|help|rooms(?:/[0-9]+(?:/media|/campaign/(?:export|[0-9a-f-]{36}))?)?|room-config/(?:rooms|[0-9]+)|admin/systems(?:/(?:updates|catalog))?)$"),
        ("POST",r"^/(?:rooms(?:/from-campaign|/[0-9]+/(?:media|campaign/(?:stage|[0-9a-f-]{36}/apply)))?|admin/systems(?:/import|/[a-z][a-z0-9-]{1,31}/(?:retire|restore|update))?)$"),
        ("PATCH",r"^/rooms/[0-9]+(?:/(?:map|scene|media/[0-9]+/visibility))?$"),
        ("DELETE",r"^/(?:cli-keys/current|rooms/[0-9]+/campaign/[0-9a-f-]{36})$"),
    ].map(|(method,pattern)|(method,Regex::new(pattern).unwrap()))
});

static GM: LazyLock<[(&str, RegexSet); 5]> = LazyLock::new(|| {
    [
        ("GET",RegexSet::new([
            r"^(?:invitations|member-options|characters|system-configuration|tags|group|items|audio|playlists|private-rolls)$",
            r"^npcs(?:/spawned)?$",
            r"^encounters(?:/[0-9]+)?$",
            r"^tables(?:/[^/]+/[^/]+)?$",
            r"^wiki(?:/search|/pages/[a-z0-9-]+)?$",
            r"^maps/[0-9]+/notations$",
        ]).unwrap()),
        ("POST",RegexSet::new([
            r"^(?:invitations|members|characters|media/bulk-delete|audio|playlists|rolls|tables/roll)$",
            r"^characters/[0-9]+/(?:unassign|portrait)$",
            r"^group/(?:hirelings|assets)/[0-9]+/image$",
            r"^calendar/(?:events|advance|set-time)$",
            r"^items(?:/[^/]+/(?:customise|retire|restore))?$",
            r"^group/(?:hirelings|assets|obligations)$",
            r"^npcs(?:/from-catalog|/[0-9]+/(?:clone|reveal))?$",
            r"^encounters(?:/[0-9]+/(?:activate|combatants|zones|roll-initiative|opening-saves|dcc-next-round|core-reaction-turn|cards))?$",
            r"^wiki/(?:folders|pages|pages/[a-z0-9-]+/reveal|pages/from-reference/[0-9]+)$",
            r"^maps/[0-9]+/(?:legend|notations|notations/undo)$",
        ]).unwrap()),
        ("PATCH",RegexSet::new([
            r"^(?:system-configuration|media/(?:bulk|[0-9]+)|audio/(?:playback|[0-9]+/tags)|playlists/[0-9]+)$",
            r"^characters/[0-9]+(?:/(?:assignment|fields))?$",
            r"^(?:items/[^/]+|npcs/[0-9]+|wiki/folders/[0-9]+)$",
            r"^group(?:/order|/(?:hirelings|assets|obligations)/[0-9]+)?$",
            r"^encounters/[0-9]+(?:/combatants/[0-9]+|/zones(?:/[0-9]+)?|/sides/[^/]+)?$",
        ]).unwrap()),
        ("PUT",RegexSet::new([
            r"^(?:calendar|wiki/pages/[a-z0-9-]+|npcs/catalog/[^/]+)$",
            r"^tags/(?:scene|character|npc|hireling)/[0-9]+$",
        ]).unwrap()),
        ("DELETE",RegexSet::new([
            r"^(?:characters/[0-9]+/portrait|group/(?:hirelings|assets)/[0-9]+/image)$",
            r"^(?:invitations|members|characters|media|npcs|audio|playlists|group/(?:assets|hirelings|obligations))/[0-9]+$",
            r"^(?:items/[^/]+|wiki/pages/[a-z0-9-]+|wiki/folders/[0-9]+)$",
            r"^encounters/[0-9]+(?:/activate|/opening-saves|/(?:combatants|zones)/[0-9]+)?$",
            r"^maps/[0-9]+/notations(?:/[0-9]+)?$",
        ]).unwrap()),
    ]
});

fn room_path(path: &str) -> Option<(i64, &str)> {
    let (room, suffix) = path.strip_prefix("/rooms/")?.split_once('/')?;
    if room.starts_with('0') || !room.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let id = room.parse::<i64>().ok()?;
    (id <= MAX_SAFE_INTEGER).then_some((id, suffix))
}

/// Only these two POSTs require inspecting JSON to establish the grant.
pub fn copy_request(method: &str, path: &str) -> bool {
    static COPY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?:items|npcs/[0-9]+)/copy-to$").unwrap());
    method == "POST" && room_path(path).is_some_and(|(_, suffix)| COPY.is_match(suffix))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub(super) enum Scope {
    Account,
    Admin,
    Gm { room: i64, destination: Option<i64> },
}

impl Scope {
    pub(super) fn for_operation(
        method: &str,
        path: &str,
        destination: Option<i64>,
    ) -> Option<Self> {
        if GENERAL
            .iter()
            .any(|(verb, re)| *verb == method && re.is_match(path))
        {
            return Some(if path.starts_with("/admin/") {
                Self::Admin
            } else {
                Self::Account
            });
        }
        let (room, suffix) = room_path(path)?;
        if copy_request(method, path) {
            let target = destination.filter(|id| (1..=MAX_SAFE_INTEGER).contains(id))?;
            return Some(Self::Gm {
                room,
                destination: Some(target),
            });
        }
        GM.iter()
            .any(|(verb, set)| *verb == method && set.is_match(suffix))
            .then_some(Self::Gm {
                room,
                destination: None,
            })
    }

    pub(super) fn denial(self) -> &'static str {
        match self {
            Self::Admin => "Only an admin can install or retire a game system.",
            _ => DENIED,
        }
    }

    pub(super) fn permits(self, db: &Connection, user: &Account) -> Result<bool> {
        // Never inherit a temporary admin session from the owner's browser.
        let seated = |room| -> Result<bool> {
            Ok(auth::role(db, user.id, room, "")?.as_deref() == Some("gm"))
        };
        Ok(match self {
            Self::Account => true,
            Self::Admin => user.role == AccountRole::Admin,
            Self::Gm { room, destination } => {
                seated(room)?
                    && match destination {
                        Some(target) => seated(target)?,
                        None => true,
                    }
            }
        })
    }
}

pub(super) fn audit_path(path: &str) -> String {
    static PRIVATE: LazyLock<[(Regex, &str); 4]> = LazyLock::new(|| {
        [
            (r"/campaign/[0-9a-f-]{36}", "/campaign/:stage"),
            (r"/wiki/pages/[a-z0-9-]+", "/wiki/pages/:slug"),
            (r"/npcs/catalog/[^/]+", "/npcs/catalog/:key"),
            (r"/items/[^/]+", "/items/:item"),
        ]
        .map(|(pattern, label)| (Regex::new(pattern).unwrap(), label))
    });
    let mut value = path.to_owned();
    for (pattern, label) in PRIVATE.iter() {
        if let std::borrow::Cow::Owned(new) = pattern.replace(&value, *label) {
            value = new;
        }
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gm_actions_require_an_exact_verb_room_and_operation() {
        for (method, suffix) in [
            ("GET", "private-rolls"),
            ("GET", "tables/book/subtable"),
            ("POST", "calendar/advance"),
            ("POST", "encounters/1/dcc-next-round"),
            ("PATCH", "characters/2/assignment"),
            ("PATCH", "characters/2/fields"),
            ("PUT", "npcs/catalog/slug"),
            ("DELETE", "maps/123/notations/456"),
        ] {
            let path = format!("/rooms/33/{suffix}");
            assert_eq!(
                Scope::for_operation(method, &path, None),
                Some(Scope::Gm {
                    room: 33,
                    destination: None
                })
            );
            assert!(Scope::for_operation(method, &format!("{path}/more"), None).is_none());
        }
        for (method, path) in [
            ("GET", "/rooms/033/private-rolls"),
            ("GET", "/rooms/9007199254740992/private-rolls"),
            ("GET", "/rooms/+1/private-rolls"),
            ("GET", "/rooms/0/private-rolls"),
            ("PUT", "/rooms/1/characters/2/fields"),
            ("PATCH", "/rooms/1/characters/2/assign"),
            ("POST", "/rooms/1/characters/2/assignment"),
            ("GET", "/rooms/1/calendar"),
            ("GET", "/rooms/1/wiki/pages/hidden/secret"),
            ("GET", "/rooms/2/admin-access"),
            ("POST", "/admin/systems/a/update"),
            ("DELETE", "/admin/systems/demo"),
        ] {
            assert!(
                Scope::for_operation(method, path, None).is_none(),
                "{method} {path}"
            );
        }
        for path in ["/rooms/2/npcs/123/copy-to", "/rooms/2/items/copy-to"] {
            for id in [None, Some(0), Some(-1), Some(MAX_SAFE_INTEGER + 1)] {
                assert!(Scope::for_operation("POST", path, id).is_none());
            }
            assert_eq!(
                Scope::for_operation("POST", path, Some(4)),
                Some(Scope::Gm {
                    room: 2,
                    destination: Some(4)
                })
            );
        }
    }

    #[test]
    fn audit_paths_hide_user_provided_identifiers() {
        for (path, safe) in [
            ("wiki/pages/secrets-1/reveal", "wiki/pages/:slug/reveal"),
            ("npcs/catalog/Private%20name", "npcs/catalog/:key"),
            ("items/rare-key/retire", "items/:item/retire"),
            (
                "campaign/00000000-1111-2222-3333-444444444444/apply",
                "campaign/:stage/apply",
            ),
        ] {
            assert_eq!(
                audit_path(&format!("/rooms/1/{path}")),
                format!("/rooms/1/{safe}")
            );
        }
    }
}
