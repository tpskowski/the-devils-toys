//! Dispatch order is part of the API. In particular, /campaign/export precedes
//! the token route. Advancement has two registrations in the reference router.
//! Rust handles both payloads in the character and Core dispatchers.
//! scripts/rust/route-contract.mjs compares the two servers directly to Express.
use crate::{
    app::{Route, Upload},
    config::Config,
};
use anyhow::{Context, Result, ensure};

const GAME: &[(&str, &str)] = &[
    ("GET", "/api/account/cli-keys"),
    ("POST", "/api/account/cli-keys"),
    ("DELETE", "/api/account/cli-keys/:id"),
    ("DELETE", "/api/cli-keys/current"),
    ("GET", "/api/rooms/:roomId/invitations"),
    ("POST", "/api/rooms/:roomId/invitations"),
    ("DELETE", "/api/rooms/:roomId/invitations/:invitationId"),
    ("GET", "/api/invitations/:token"),
    ("POST", "/api/invitations/:token/redeem"),
    ("GET", "/api/rooms/:roomId/characters"),
    ("POST", "/api/rooms/:roomId/instafunnel"),
    ("POST", "/api/rooms/:roomId/manual-build-preview"),
    ("POST", "/api/rooms/:roomId/characters"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/finish-build",
    ),
    ("POST", "/api/rooms/:roomId/characters/:characterId/shop"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/possessions",
    ),
    ("POST", "/api/rooms/:roomId/characters/:characterId/spend"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/recovery",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/entry-marks",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/advancement",
    ),
    ("PATCH", "/api/rooms/:roomId/characters/:characterId/fields"),
    ("PATCH", "/api/rooms/:roomId/characters/:characterId"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/creation/roll",
    ),
    (
        "PATCH",
        "/api/rooms/:roomId/characters/:characterId/creation",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/creation/finish",
    ),
    ("GET", "/api/rooms/:roomId/characters/:characterId/portrait"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/portrait",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/characters/:characterId/portrait",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/characters/:characterId/creation",
    ),
    ("DELETE", "/api/rooms/:roomId/characters/:characterId"),
    ("POST", "/api/rooms/:roomId/characters/:characterId/claim"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/unassign",
    ),
    ("PATCH", "/api/rooms/:roomId/active-character"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/linked-character",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/meter-check",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/spotlight",
    ),
    ("GET", "/api/rooms/:roomId/roulette"),
    ("POST", "/api/rooms/:roomId/roulette/:checkId"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/back-from-the-dead",
    ),
    ("POST", "/api/rooms/:roomId/characters/:characterId/check"),
    ("POST", "/api/rooms/:roomId/thief-checks/:messageId/luck"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/weapon-attack",
    ),
    ("POST", "/api/rooms/:roomId/dcc-attacks/:messageId/:action"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/advancement/grant",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/advancement",
    ),
    (
        "GET",
        "/api/rooms/:roomId/characters/:characterId/level-up/hp-roll",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/level-up/hp-roll",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/level-up",
    ),
    ("GET", "/api/rooms/:roomId/system-configuration"),
    ("PATCH", "/api/rooms/:roomId/system-configuration"),
    ("GET", "/api/rooms/:roomId/media"),
    ("POST", "/api/rooms/:roomId/media"),
    ("PATCH", "/api/rooms/:roomId/map"),
    ("PATCH", "/api/rooms/:roomId/scene"),
    ("PATCH", "/api/rooms/:roomId/media/bulk"),
    ("POST", "/api/rooms/:roomId/media/bulk-delete"),
    ("PATCH", "/api/rooms/:roomId/media/:mediaId/visibility"),
    ("PATCH", "/api/rooms/:roomId/media/:mediaId"),
    ("POST", "/api/rooms/:roomId/references/:mediaId/reveal"),
    ("DELETE", "/api/rooms/:roomId/media/:mediaId"),
    ("GET", "/api/media/:mediaId/thumbnail"),
    ("GET", "/api/media/:mediaId/file"),
    ("GET", "/api/rooms/:roomId/audio"),
    ("POST", "/api/rooms/:roomId/audio"),
    ("PATCH", "/api/rooms/:roomId/audio/playback"),
    ("DELETE", "/api/rooms/:roomId/audio/:mediaId"),
    ("GET", "/api/rooms/:roomId/system-sounds/:soundId"),
    ("GET", "/api/rooms/:roomId/npcs/revealed"),
    ("GET", "/api/rooms/:roomId/npcs"),
    ("GET", "/api/rooms/:roomId/npcs/spawned"),
    ("POST", "/api/rooms/:roomId/npcs"),
    ("PATCH", "/api/rooms/:roomId/npcs/:npcId"),
    ("POST", "/api/rooms/:roomId/npcs/:npcId/reveal"),
    ("POST", "/api/rooms/:roomId/npcs/:npcId/clone"),
    ("POST", "/api/rooms/:roomId/npcs/:npcId/copy-to"),
    ("POST", "/api/rooms/:roomId/npcs/from-catalog"),
    ("PUT", "/api/rooms/:roomId/npcs/catalog/:key"),
    ("DELETE", "/api/rooms/:roomId/npcs/:npcId"),
    (
        "GET",
        "/api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId/attack-table",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId/attack-table",
    ),
    ("GET", "/api/rooms/:roomId/tables"),
    ("GET", "/api/rooms/:roomId/tables/:setId/:tableId"),
    ("GET", "/api/rooms/:roomId/rules-tables/:setId/:tableId"),
    ("POST", "/api/rooms/:roomId/tables/roll"),
    ("GET", "/api/table-sets"),
    ("GET", "/api/table-sets/:setId"),
    ("POST", "/api/table-sets"),
    ("PATCH", "/api/table-sets/:setId"),
    ("POST", "/api/table-sets/:setId/duplicate"),
    ("DELETE", "/api/table-sets/:setId"),
    ("GET", "/api/table-tags"),
    ("POST", "/api/table-tags"),
    ("PATCH", "/api/table-tags/:slug"),
    ("POST", "/api/table-tags/:slug/merge"),
    ("DELETE", "/api/table-tags/:slug"),
    ("GET", "/api/rooms/:roomId/tags"),
    ("PUT", "/api/rooms/:roomId/tags/:subject/:subjectId"),
    ("GET", "/api/tables-app"),
    ("GET", "/api/rooms/:roomId/group"),
    ("GET", "/api/rooms/:roomId/group/core-chase"),
    ("POST", "/api/rooms/:roomId/group/core-chase"),
    ("GET", "/api/rooms/:roomId/group/core-plan-b"),
    ("POST", "/api/rooms/:roomId/group/core-plan-b"),
    ("POST", "/api/rooms/:roomId/group/core-heat"),
    ("POST", "/api/rooms/:roomId/group/core-recovery"),
    ("GET", "/api/rooms/:roomId/group/core-supporting"),
    ("POST", "/api/rooms/:roomId/group/core-supporting"),
    ("GET", "/api/rooms/:roomId/group/core-feats"),
    ("POST", "/api/rooms/:roomId/group/core-feats"),
    ("GET", "/api/rooms/:roomId/group/core-time-out"),
    ("POST", "/api/rooms/:roomId/group/core-time-out"),
    ("PATCH", "/api/rooms/:roomId/group"),
    ("POST", "/api/rooms/:roomId/group/hirelings"),
    ("PATCH", "/api/rooms/:roomId/group/hirelings/:hirelingId"),
    ("DELETE", "/api/rooms/:roomId/group/hirelings/:hirelingId"),
    ("POST", "/api/rooms/:roomId/group/hirelings/roll"),
    ("POST", "/api/rooms/:roomId/group/assets"),
    ("PATCH", "/api/rooms/:roomId/group/assets/:assetId"),
    ("DELETE", "/api/rooms/:roomId/group/assets/:assetId"),
    ("POST", "/api/rooms/:roomId/group/obligations"),
    (
        "PATCH",
        "/api/rooms/:roomId/group/obligations/:obligationId",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/group/obligations/:obligationId",
    ),
    ("PATCH", "/api/rooms/:roomId/group/order"),
    ("GET", "/api/rooms/:roomId/group/:kind/:rowId/image"),
    ("POST", "/api/rooms/:roomId/group/:kind/:rowId/image"),
    ("DELETE", "/api/rooms/:roomId/group/:kind/:rowId/image"),
    ("GET", "/api/rooms/:roomId/encounters"),
    ("GET", "/api/rooms/:roomId/encounters/:encounterId"),
    ("POST", "/api/rooms/:roomId/encounters"),
    ("POST", "/api/rooms/:roomId/encounters/:encounterId/cards"),
    ("PATCH", "/api/rooms/:roomId/encounters/:encounterId"),
    ("DELETE", "/api/rooms/:roomId/encounters/:encounterId"),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/activate",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/encounters/:encounterId/activate",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/dcc-next-round",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/core-reaction-turn",
    ),
    (
        "PATCH",
        "/api/rooms/:roomId/encounters/:encounterId/sides/:side",
    ),
    ("POST", "/api/rooms/:roomId/encounters/:encounterId/zones"),
    ("PATCH", "/api/rooms/:roomId/encounters/:encounterId/zones"),
    (
        "PATCH",
        "/api/rooms/:roomId/encounters/:encounterId/zones/:zoneId",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/encounters/:encounterId/zones/:zoneId",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/combatants",
    ),
    (
        "PATCH",
        "/api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/encounters/:encounterId/combatants/:combatantId",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/roll-initiative",
    ),
    (
        "POST",
        "/api/rooms/:roomId/encounters/:encounterId/opening-saves",
    ),
    (
        "DELETE",
        "/api/rooms/:roomId/encounters/:encounterId/opening-saves",
    ),
    ("PUT", "/api/rooms/:roomId/admin-access"),
    ("GET", "/api/rooms/:roomId/member-options"),
    ("POST", "/api/rooms/:roomId/members"),
    ("DELETE", "/api/rooms/:roomId/members/:accountId"),
    ("DELETE", "/api/rooms/:roomId"),
];
const OTHER_MOUNTS: &[(&str, &str)] = &[
    ("POST", "/api/management/themes/preview"),
    ("POST", "/api/management/themes/image"),
    ("POST", "/api/management/themes"),
    ("PUT", "/api/management/themes/:id"),
    ("DELETE", "/api/management/themes/:id"),
    ("PUT", "/api/management/maintenance"),
    ("GET", "/api/management"),
    ("POST", "/api/management/rooms"),
    ("PATCH", "/api/management/rooms/:roomId"),
    ("DELETE", "/api/management/rooms/:roomId"),
    ("POST", "/api/management/players"),
    ("POST", "/api/management/players/:playerId/password-reset"),
    ("PATCH", "/api/management/players/:playerId/password"),
    ("PATCH", "/api/management/players/:playerId/role"),
    ("PUT", "/api/management/players/:playerId/rooms/:roomId"),
    ("DELETE", "/api/management/players/:playerId/rooms/:roomId"),
    ("POST", "/api/management/characters"),
    ("PATCH", "/api/management/characters/:characterId"),
    (
        "PATCH",
        "/api/rooms/:roomId/characters/:characterId/assignment",
    ),
    ("DELETE", "/api/management/characters/:characterId"),
    ("GET", "/api/theme-assets/:hash"),
    ("GET", "/api/themes/:id/design/:hash/:compiler"),
    ("GET", "/api/themes"),
    ("GET", "/api/maintenance"),
    ("GET", "/api/status"),
    ("POST", "/api/login"),
    ("POST", "/api/logout"),
    ("GET", "/api/me"),
    ("POST", "/api/password-reset/open"),
    ("POST", "/api/password-reset"),
    ("GET", "/api/rooms/:roomId/maps/:mediaId/notations"),
    ("POST", "/api/rooms/:roomId/maps/:mediaId/notations"),
    (
        "DELETE",
        "/api/rooms/:roomId/maps/:mediaId/notations/:notationId",
    ),
    ("POST", "/api/rooms/:roomId/maps/:mediaId/notations/undo"),
    ("DELETE", "/api/rooms/:roomId/maps/:mediaId/notations"),
    ("GET", "/api/room-config/rooms"),
    ("GET", "/api/room-config/:roomId"),
    ("GET", "/api/rooms/:roomId/items"),
    ("POST", "/api/rooms/:roomId/items"),
    ("PATCH", "/api/rooms/:roomId/items/:itemId"),
    ("DELETE", "/api/rooms/:roomId/items/:itemId"),
    ("POST", "/api/rooms/:roomId/items/:itemId/retire"),
    ("POST", "/api/rooms/:roomId/items/:itemId/restore"),
    ("POST", "/api/rooms/:roomId/items/:itemId/customise"),
    ("POST", "/api/rooms/:roomId/items/copy-to"),
    ("GET", "/api/rooms/:roomId/playlists"),
    ("POST", "/api/rooms/:roomId/playlists"),
    ("PATCH", "/api/rooms/:roomId/playlists/:playlistId"),
    ("DELETE", "/api/rooms/:roomId/playlists/:playlistId"),
    ("PATCH", "/api/rooms/:roomId/audio/:mediaId/tags"),
    ("POST", "/api/rooms/from-campaign"),
    ("POST", "/api/rooms/:roomId/campaign/stage"),
    ("GET", "/api/rooms/:roomId/campaign/export"),
    ("GET", "/api/rooms/:roomId/campaign/:token"),
    ("POST", "/api/rooms/:roomId/campaign/:token/review"),
    ("POST", "/api/rooms/:roomId/campaign/:token/apply"),
    ("DELETE", "/api/rooms/:roomId/campaign/:token"),
    ("GET", "/api/help"),
    ("GET", "/api/help/images/:name"),
    ("GET", "/api/rooms/:roomId/wiki"),
    ("GET", "/api/rooms/:roomId/wiki/pages/:slug"),
    ("POST", "/api/rooms/:roomId/wiki/pages"),
    ("PUT", "/api/rooms/:roomId/wiki/pages/:slug"),
    ("POST", "/api/rooms/:roomId/wiki/pages/:slug/reveal"),
    ("POST", "/api/rooms/:roomId/maps/:mediaId/legend"),
    ("DELETE", "/api/rooms/:roomId/wiki/pages/:slug"),
    ("POST", "/api/rooms/:roomId/wiki/folders"),
    ("PATCH", "/api/rooms/:roomId/wiki/folders/:folderId"),
    ("DELETE", "/api/rooms/:roomId/wiki/folders/:folderId"),
    ("GET", "/api/rooms/:roomId/wiki/search"),
    ("GET", "/api/rooms/:roomId/wiki/mentionables"),
    (
        "POST",
        "/api/rooms/:roomId/wiki/pages/from-reference/:mediaId",
    ),
    ("GET", "/api/me/dice"),
    ("PUT", "/api/me/dice"),
    ("PATCH", "/api/me/dice"),
    ("GET", "/api/rooms/:roomId/dice"),
    ("GET", "/api/admin/systems"),
    ("POST", "/api/admin/systems"),
    ("GET", "/api/systems/schema"),
    ("GET", "/api/admin/systems/catalog"),
    ("GET", "/api/admin/systems/updates"),
    ("POST", "/api/admin/systems/import"),
    ("POST", "/api/admin/systems/:systemId/update"),
    ("GET", "/api/admin/systems/:systemId/export"),
    ("POST", "/api/admin/systems/:systemId/retire"),
    ("POST", "/api/admin/systems/:systemId/restore"),
    ("DELETE", "/api/admin/systems/:systemId"),
    ("POST", "/api/setup"),
];
const DIRECT: &[(&str, &str)] = &[
    ("GET", "/api/project/:document"),
    ("GET", "/api/accounts"),
    ("POST", "/api/accounts"),
    ("PATCH", "/api/accounts/:accountId/password"),
    ("GET", "/api/rooms"),
    ("POST", "/api/rooms"),
    ("GET", "/api/rooms/:roomId"),
    ("PATCH", "/api/rooms/:roomId"),
    ("PUT", "/api/rooms/:roomId/calendar"),
    ("POST", "/api/rooms/:roomId/calendar/events"),
    ("POST", "/api/rooms/:roomId/calendar/advance"),
    ("POST", "/api/rooms/:roomId/calendar/set-time"),
    ("GET", "/api/rooms/:roomId/messages"),
    ("DELETE", "/api/rooms/:roomId/messages"),
    ("POST", "/api/rooms/:roomId/messages"),
    ("GET", "/api/rooms/:roomId/rolls/core-hero"),
    ("POST", "/api/rooms/:roomId/rolls/core-cover"),
];
const CLEANUP: &[(&str, &str)] = &[
    ("GET", "/api/rooms/:roomId/private-rolls/clear-preview"),
    ("DELETE", "/api/rooms/:roomId/private-rolls"),
];
const ROLLS: &[(&str, &str)] = &[
    ("GET", "/api/rooms/:roomId/rolls/pending"),
    ("POST", "/api/rooms/:roomId/rolls/protection"),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/mercurial-effect",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/cast-spell",
    ),
    (
        "POST",
        "/api/rooms/:roomId/characters/:characterId/cleric-spell",
    ),
    ("POST", "/api/rooms/:roomId/rolls/keep"),
    ("POST", "/api/rooms/:roomId/rolls"),
    (
        "GET",
        "/api/rooms/:roomId/rolls/:visibility/:messageId/push",
    ),
    (
        "POST",
        "/api/rooms/:roomId/rolls/:visibility/:messageId/push",
    ),
    ("GET", "/api/rooms/:roomId/private-rolls"),
    ("GET", "/api/rooms/:roomId/rules"),
];

fn upload(config: &Config, method: &str, path: &str) -> Result<Option<Upload>> {
    if method != "POST" {
        return Ok(None);
    }
    let limit = |name: &str, default: f64| -> Result<u64> {
        let mb = config.settings[name]
            .as_str()
            .map(str::parse::<f64>)
            .transpose()
            .with_context(|| format!("Invalid {name}"))?
            .unwrap_or(default);
        ensure!(
            mb.is_finite() && mb >= 0. && mb <= (u64::MAX >> 20) as f64,
            "Invalid {name}"
        );
        Ok((mb * 1048576.) as u64)
    };
    let (field, limit, max_fields) = match path {
        "/api/rooms/:roomId/characters/:characterId/portrait"
        | "/api/rooms/:roomId/group/:kind/:rowId/image" => ("file", 5 << 20, None),
        "/api/rooms/:roomId/media" => (
            "file",
            limit("DEVILS_TOYS_SCENE_IMAGE_LIMIT_MB", 60.)?,
            None,
        ),
        "/api/rooms/:roomId/audio" => ("file", limit("DEVILS_TOYS_AUDIO_LIMIT_MB", 50.)?, None),
        "/api/rooms/from-campaign" | "/api/rooms/:roomId/campaign/stage" => {
            ("campaign", config.campaign_limit, None)
        }
        "/api/admin/systems" => ("bundle", limit("DEVILS_TOYS_SYSTEM_LIMIT_MB", 25.)?, None),
        "/api/management/themes/preview" => ("bundle", 8 << 20, Some(0)),
        _ => return Ok(None),
    };
    Ok(Some(Upload {
        field: field.into(),
        limit,
        max_fields,
    }))
}
/// OPTIONS answers stop at a matching mounted router. The room admin
/// route for /rooms/:roomId precedes both campaign creation and the
/// direct room handlers. Direct routes share a GET fallback with the SPA.
/// The cleanup router handles DELETE before the later history GET.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mount {
    Game,
    Other,
    Cleanup,
    Direct,
}

pub fn mount(index: usize) -> Mount {
    let direct = GAME.len() + OTHER_MOUNTS.len();
    let cleanup = direct + DIRECT.len();
    if index < GAME.len() {
        Mount::Game
    } else if index < direct {
        Mount::Other
    } else if (cleanup..cleanup + CLEANUP.len()).contains(&index) {
        Mount::Cleanup
    } else {
        Mount::Direct
    }
}
fn handlers() -> impl Iterator<Item = &'static (&'static str, &'static str)> {
    GAME.iter()
        .chain(OTHER_MOUNTS)
        .chain(DIRECT)
        .chain(CLEANUP)
        .chain(ROLLS)
}
pub fn game(config: &Config) -> Result<Vec<Route>> {
    handlers()
        .map(|&(method, path)| {
            Ok(Route {
                method: method.into(),
                path: path.into(),
                upload: upload(config, method, path)?,
            })
        })
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn all_game_routes_have_native_handlers() {
        let mut missing = vec![];
        for &(method, path) in handlers() {
            let input = json!({"method":method,"resource":path,"body":{}});
            if !crate::game::supports(&input)
                && !crate::editor::shared(&input)
                && !crate::identity::supports(path)
                && !path.starts_with("/api/admin/systems")
                && !matches!(
                    path,
                    "/api/setup"
                        | "/api/login"
                        | "/api/me"
                        | "/api/logout"
                        | "/api/tables-app"
                        | "/api/management/themes/preview"
                        | "/api/management/themes/image"
                        | "/api/systems/schema"
                )
            {
                missing.push(format!("{method} {path}"));
            }
        }
        assert!(missing.is_empty(), "No native handler for {missing:?}");
    }
}
