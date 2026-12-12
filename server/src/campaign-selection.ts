import { tableImportWarning, type Campaign } from "./campaign-bundles.js";
import { campaignWikiDirectives } from "./campaign-wiki-mentions.js";

interface Part {
  id: string;
  kind: string;
  label: string;
}

function roomParts({ systemConfiguration, groupState, ...settings }: Campaign["room"]) {
  return { systemConfiguration, groupState, settings };
}

/** IDs are opaque selection keys. They are never used to open files. */
export function campaignParts(campaign: Campaign) {
  const parts: Part[] = [];
  for (const file of campaign.media)
    parts.push({ id: file.path, kind: file.folder, label: file.displayName || file.filename });
  for (const kind of [
    "playlists",
    "characters",
    "npcs",
    "encounters",
    "tables",
    "hirelings",
    "assets",
    "obligations"
  ] as const)
    for (const entry of campaign[kind]) parts.push({ id: entry.path, kind, label: entry.name || entry.path });
  campaign.items.added.forEach((item, i) => parts.push({ id: `add:${i}`, kind: "items", label: item.name }));
  campaign.items.retired.forEach((id, i) => parts.push({ id: `retire:${i}`, kind: "items", label: `Retire ${id}` }));
  // Keep page-to-page mentions, folder order and visibility together.
  if (campaign.wiki.pages.length || campaign.wiki.folders.length)
    parts.push({ id: "wiki", kind: "wiki", label: "All pages and folders" });
  const { settings, groupState, systemConfiguration } = roomParts(campaign.room);
  if (campaign.calendar) parts.push({ id: "calendar", kind: "settings", label: "Replace and enable calendar" });
  if (groupState) parts.push({ id: "group", kind: "settings", label: "Shared group sheet" });
  if (Object.keys(settings).length)
    parts.push({ id: "room", kind: "settings", label: "Room name, theme and switches" });
  if (systemConfiguration) parts.push({ id: "rules", kind: "settings", label: "Merge campaign books into this room" });
  return parts;
}

/** Both review and commit derive the same subset from the validated stage. */
export function selectCampaign(campaign: Campaign, selection: string[]) {
  const parts = campaignParts(campaign);
  const available = new Map(parts.map((part) => [part.id, part]));
  const selected = new Set(selection);
  if (!selected.size || selected.size !== selection.length || selection.some((id) => !available.has(id)))
    throw new Error("Choose one or more parts listed in this campaign.");
  const included = new Set(selected);
  const chosen = (entry: { path: string }) => included.has(entry.path);
  const playlists = campaign.playlists.filter(chosen);
  for (const playlist of playlists) for (const track of playlist.tracks) included.add(track);
  const encounters = campaign.encounters.filter(chosen);
  for (const encounter of encounters) {
    if (encounter.map) included.add(encounter.map);
    for (const actor of encounter.combatants) {
      if (actor.npc) included.add(actor.npc);
      if (actor.hireling) included.add(actor.hireling);
    }
  }

  const wiki = selected.has("wiki") ? campaign.wiki : { pages: [], folders: [] };
  if (wiki.pages.length) {
    // Only resolve mentions against their own kind. A Markdown target cannot
    // opt the room into a settings change or an item retirement.
    const targets = new Map<string, string>();
    for (const entry of campaign.media) targets.set("asset:" + entry.path, entry.path);
    for (const entry of campaign.npcs) targets.set("npc:" + entry.path, entry.path);
    for (const entry of campaign.hirelings) targets.set("follower:" + entry.path, entry.path);
    campaign.items.added.forEach((item, i) => {
      if (item.key) targets.set("item:items/index.json#" + item.key, `add:${i}`);
    });
    for (const page of wiki.pages) {
      if (page.map) included.add(page.map);
      for (const { kind, target } of campaignWikiDirectives(page.markdown, "path")) {
        const id = targets.get(kind + ":" + target);
        if (id) included.add(id);
      }
    }
  }

  const { settings, groupState, systemConfiguration } = roomParts(campaign.room);

  const tables = campaign.tables.filter(chosen);
  const warnings = campaign.warnings.filter(
    (line) =>
      line !== tableImportWarning(campaign.tables.length) && (selected.has("room") || !line.startsWith("room.json "))
  );
  if (tables.length) warnings.push(tableImportWarning(tables.length));
  const subset: Campaign = {
    ...campaign,
    room: {
      ...(selected.has("room") ? settings : {}),
      ...(selected.has("group") ? { groupState } : {}),
      // Dependencies never opt the room into permanent configuration changes.
      ...(selected.has("rules") ? { systemConfiguration } : {})
    },
    calendar: selected.has("calendar") ? campaign.calendar : undefined,
    media: campaign.media.filter(chosen),
    playlists,
    encounters,
    wiki,
    tables,
    warnings,
    characters: campaign.characters.filter(chosen),
    npcs: campaign.npcs.filter(chosen),
    hirelings: campaign.hirelings.filter(chosen),
    assets: campaign.assets.filter(chosen),
    obligations: campaign.obligations.filter(chosen),
    items: {
      added: campaign.items.added.filter((_, i) => included.has(`add:${i}`)),
      retired: campaign.items.retired.filter((_, i) => included.has(`retire:${i}`))
    }
  };
  return {
    campaign: subset,
    // Keep original item indices even after filtering items/index.json.
    parts: parts.filter((part) => included.has(part.id)),
    required: parts.filter((part) => included.has(part.id) && !selected.has(part.id)),
    takeRoomSettings: selected.has("room") || selected.has("group") || selected.has("calendar")
  };
}
