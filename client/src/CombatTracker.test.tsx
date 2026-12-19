import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { CharacterFieldDefinition } from "@devils-toys/shared";
import { CombatTracker } from "./CombatTracker";
import { CombatantSheet } from "./CombatantSheet";
import type { EncounterCombatant, EncounterRecord } from "./EncounterPage";
import { EncounterMap } from "./EncounterMap";
import { EncounterZones } from "./EncounterZones";

const track: CharacterFieldDefinition = {
  key: "gritLost",
  label: "Grit lost",
  kind: "number",
  inEncounter: true,
  meter: {
    max: 12,
    clickable: true,
    shape: "shield",
    markers: [
      { at: 8, label: "Bad", reminder: "Suffer a condition" },
      { at: 12, label: "Power", reminder: "Gain 1 power" }
    ]
  }
};
const hero: EncounterCombatant = {
  id: 1,
  kind: "character",
  name: "Hero",
  side: "party",
  initiative: null,
  actsFirstTurn: null,
  sortOrder: 0,
  included: true,
  resources: [{ field: track, value: 11, capacityValue: 7 }],
  character: {
    id: 1,
    name: "Hero",
    ownerAccountId: 2,
    ownerUsername: "Player",
    sheet: { gritLost: 11, powers: "Manual power" },
    portraitUrl: null,
    warnings: [],
    activeBy: [],
    sheetDefinition: {
      sections: [
        { id: "powers", label: "Hero powers", fields: [{ key: "powers", label: "Power description", kind: "text" }] }
      ],
      lists: []
    }
  }
};
const encounter: EncounterRecord = {
  id: 1,
  name: "Encounter",
  active: true,
  media: null,
  display: "zones",
  zones: [],
  individualInitiative: false,
  sides: [],
  combatants: [hero],
  initiative: {
    model: "side",
    sideOrder: "fixed",
    sides: [
      { id: "party", label: "Party" },
      { id: "enemies", label: "Enemies" }
    ]
  },
  rangedWeaponIcon: "bow",
  system: "toybox"
};
const render = (role: "gm" | "player", accountId = 2, combatant = hero, readOnly = false, system = encounter.system) =>
  renderToStaticMarkup(
    <CombatTracker
      roomId={1}
      encounter={{ ...encounter, combatants: [combatant], system }}
      viewer={{ role, accountId }}
      readOnly={readOnly}
      onInspect={() => {}}
      onRolled={() => {}}
      traits={[]}
      onChanged={() => {}}
    />
  );

it("shows the active DCC round to everyone and only lets the GM advance it", () => {
  const tracker = (role: "gm" | "player", readOnly = false) =>
    renderToStaticMarkup(
      <CombatTracker
        roomId={1}
        encounter={{ ...encounter, dccRound: 3 }}
        viewer={{ role, accountId: 2 }}
        readOnly={readOnly}
        onInspect={() => {}}
        onRolled={() => {}}
        traits={[]}
        onChanged={() => {}}
      />
    );
  expect(tracker("gm")).toContain("Next round");
  expect(tracker("player")).toContain("Round 3");
  expect(tracker("player")).not.toContain("Next round");
  expect(tracker("gm", true)).not.toContain("Next round");
  expect(render("gm")).not.toContain("Next round");
});

it("ranks individual totals ahead of unrolled combatants and restricts editing to the GM", () => {
  const ranked = {
    ...encounter,
    initiative: { ...encounter.initiative, model: "individual" as const },
    combatants: [null, -1, 14].map((initiative, id) => ({
      ...hero,
      id: id + 1,
      name: ["Waiting", "Slow", "Quick"][id],
      initiative
    }))
  };
  const tracker = (role: "gm" | "player", readOnly = false) =>
    renderToStaticMarkup(
      <CombatTracker
        roomId={1}
        encounter={ranked}
        viewer={{ role, accountId: 2 }}
        readOnly={readOnly}
        onInspect={() => {}}
        onRolled={() => {}}
        traits={[]}
        onChanged={() => {}}
      />
    );
  const gm = tracker("gm");
  expect(gm).toMatch(/Initiative for Quick.*Initiative for Slow.*Initiative for Waiting/);
  expect(tracker("player")).not.toContain("Initiative for");
  expect(tracker("gm", true)).not.toContain("Initiative for");
  expect(tracker("player")).toContain('class="combat-tracker-position">14');
});
it("renders the Hero's Grit and capacity without an HP control or automated rewards", () => {
  const html = render("player");
  expect(html).toContain("Grit lost");
  expect(html).toContain("Recorded loss is 11, above the available 7 boxes");
  expect((html.match(/data-unavailable="true"/g) ?? []).length).toBe(5);
  expect(html).not.toContain("Suffer a condition");
  expect(html).not.toContain("Gain 1 power");
  expect(html).not.toContain("hit points");
  expect(html).not.toContain("combat-tracker-hp");
  expect(html).not.toContain("<input");
});
it("permits manual box controls only for the owner and GM", () => {
  expect((render("player").match(/disabled=""/g) ?? []).length).toBe(5);
  expect((render("gm", 9).match(/disabled=""/g) ?? []).length).toBe(5);
  expect((render("player", 9).match(/disabled=""/g) ?? []).length).toBe(12);
});
it("keeps the owner's tracker and unplaced tokens readable in player preview", () => {
  const tracker = render("player", 2, { ...hero, hpCurrent: 4, hpMax: 6 }, true);
  expect(tracker).toContain("4/6");
  expect(tracker).not.toContain("Hero&#x27;s hit points");
  expect((tracker.match(/disabled=""/g) ?? []).length).toBe(12);

  const zones = renderToStaticMarkup(
    <EncounterZones roomId={1} encounter={encounter} isGm={false} viewerId={2} readOnly onChanged={() => {}} />
  );
  expect(zones).toContain('aria-label="Not in a zone"');
  expect(zones).toContain('aria-label="Hero"');
  expect(zones).not.toContain("Move Hero");

  const map = renderToStaticMarkup(
    <EncounterMap
      roomId={1}
      encounter={{
        ...encounter,
        media: {
          id: 1,
          roomId: 1,
          kind: "map",
          url: "/fixture-map",
          filename: "Map",
          mimeType: "image/png",
          size: 1,
          visible: true,
          createdAt: "2026-01-01"
        }
      }}
      isGm={false}
      viewerId={2}
      readOnly
      onChanged={() => {}}
    />
  );
  expect(map).toContain('aria-label="Hero"');
  expect(map).not.toContain("Move Hero");
  expect(map).not.toContain("Drag or select a token");
});
it("keeps legacy HP controls and displays the profile's printed reminder on a full track", () => {
  expect(render("player", 2, { ...hero, resources: undefined, hpCurrent: 4, hpMax: 6 })).toContain(
    "Hero&#x27;s hit points"
  );
  expect(render("player", 2, { ...hero, resources: [{ field: track, value: 3 }] })).toContain("Gain 1 power");
});
it("keeps the Outgunned Grit box labels without repeating their reminders in the encounter tracker", () => {
  const html = render("player", 2, { ...hero, resources: [{ field: track, value: 0 }] }, false, "outgunned");
  expect(html).toContain('<small aria-hidden="true">Bad</small>');
  expect(html).toContain('<small aria-hidden="true">Power</small>');
  expect(html).not.toContain("Suffer a condition");
  expect(html).not.toContain("Gain 1 power");
});
it("opens the Hero's effective sheet in encounter details instead of the room default", () => {
  const html = renderToStaticMarkup(
    <CombatantSheet
      combatant={hero}
      system="toybox"
      characterSheet={{ sections: [{ id: "room", label: "Room-only section", fields: [] }], lists: [] }}
      roomId={1}
      isGm={false}
      onChanged={() => {}}
      onClose={() => {}}
    />
  );
  expect(html).toContain("Hero powers");
  expect(html).toContain("Manual power");
  expect(html).not.toContain("Room-only section");
});

it("shows NPC Defense directly below Attack in the tracker", () => {
  const html = render("player", 2, {
    ...hero,
    kind: "npc",
    side: "enemies",
    npcAttackDifficulty: "double-critical",
    npcDefenseDifficulty: "basic"
  });
  expect(html).toContain(
    '<span class="combat-tracker-difficulty"><span>Attack: 2 Critical</span><span>Defense: Basic</span></span>'
  );
});

it("shows current NPC Grit on the encounter sheet, including zero, and keeps private statblocks hidden", () => {
  for (const remaining of [8, 0]) {
    const sheet = (isGm: boolean) =>
      renderToStaticMarkup(
        <CombatantSheet
          combatant={{
            ...hero,
            kind: "npc",
            hpCurrent: remaining,
            hpMax: 9,
            statblock: isGm ? { grit: 9, activeFeats: "Echo: flight" } : undefined
          }}
          system="toybox"
          roomId={1}
          encounterId={2}
          isGm={isGm}
          npcStatblock={{
            hitPointsKey: "grit",
            fields: [
              { key: "grit", kind: "number", label: "Grit remaining" },
              { key: "activeFeats", kind: "text", label: "Active Enemy Feats", editableInEncounter: true }
            ]
          }}
          onClose={() => {}}
          onChanged={() => {}}
        />
      );
    expect(sheet(true)).toContain(`<dt>Grit remaining</dt><dd>${remaining}</dd>`);
    expect(sheet(true)).toContain("Echo: flight");
    expect(sheet(false)).not.toContain("Grit remaining");
    expect(sheet(false)).not.toContain("Active Enemy Feats");
  }
});
