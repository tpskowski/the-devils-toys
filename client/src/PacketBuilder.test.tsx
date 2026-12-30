import { describe, it, expect } from "vitest";
import { PacketBuilder } from "./PacketBuilder";
import { renderToStaticMarkup } from "react-dom/server";
import { resolvePacketGuide, type ResolvedCreationDefinition } from "@devils-toys/shared";
import { mirrorChoices, PacketInvitation, packetPortraitChoices } from "./PacketPortraits";
const options = ["Pilot", "Echo"];
const scriptFields = { alias: "$name", address: "address" };
const resolveGuide = (config = definition()) => resolvePacketGuide(config, "fleet")!;
function definition(): ResolvedCreationDefinition {
  return {
    label: "Join the fleet",
    packetGuide: {
      packetStep: "job",
      resetSteps: ["kit"],
      presentation: {
        title: "Fleet",
        subtitle: "Crew",
        invitation: "Join",
        resumeLabel: "Resume",
        changeWarning: "Reset kit",
        entriesLabel: "Kit",
        namePlaceholder: "Alias",
        pronounStep: "address",
        mirrorHint: "Copy another pilot",
        lineup: options,
        gallery: [],
        portraitPrefix: "fleet-",
        profiles: options.map((name) => ({ name, count: 1, fixed: ["Badge"], mirror: name === "Echo" })),
        pages: [
          { kind: "choice", step: "job", label: "Job", title: "Job" },
          { kind: "portrait", step: "start", label: "Portrait", title: "Pick a portrait" },
          { kind: "identity", step: "alias", label: "Name", title: "Alias" },
          { kind: "entries", step: "kit", label: "Kit", title: "Kit" },
          { kind: "review", step: "finish", label: "Finish", title: "Finish" }
        ]
      }
    },
    steps: [
      { step: { kind: "rules", id: "start", label: "Agreements", rulesQuery: "Start" } },
      {
        step: { kind: "packet", id: "job", label: "Job", under: "Jobs", into: { field: "job" } },
        options: options.map((name) => ({
          name,
          tables: [],
          gear: ["Badge", "Radar", "Scanner"].filter(Boolean).map((title) => "**" + title + ":** Prompt?")
        }))
      },
      {
        step: {
          id: "kit",
          kind: "grant",
          label: "Cards",
          reviewFrom: ["job"],
          entryInto: { field: "cards" }
        }
      },
      ...Object.entries(scriptFields).map(([id, field]) => ({ step: { id, field, label: id, kind: "text" as const } })),
      { step: { kind: "rules", id: "finish", label: "Review", rulesQuery: "Finish" } }
    ]
  };
}

describe("Packet character creation", () => {
  it("resumes portrait selection before Name and skips it for Echo", () => {
    const render = (job: string, stepId: string) =>
      renderToStaticMarkup(
        <PacketBuilder
          roomId={1}
          draftKey="test"
          guide={resolveGuide()}
          rulesMarkdown=""
          character={{
            id: 1,
            ownerAccountId: 1,
            ownerUsername: "Actor",
            name: "New character",
            sheet: { job },
            warnings: [],
            portraitUrl: null,
            activeBy: [],
            creation: { system: "fleet", stepId, steps: {} }
          }}
          onCharacter={() => {}}
          onClose={() => {}}
          onStandard={() => {}}
        />
      );
    const normal = render("Pilot", "start");
    expect(normal).toContain('data-appearance="floral"');
    expect(normal).toContain("Pick a portrait");
    expect(normal).toContain("packet-guide-gallery-grid");
    expect(normal).toMatch(/aria-label="Job".*aria-label="Portrait".*aria-label="Name"/);
    const twin = render("Echo", "alias");
    expect(twin).not.toContain('aria-label="Portrait"');
    expect(twin).toContain("Copy another pilot");
  });
  it("can inherit the room appearance and read independent profiles", () => {
    const config = definition();
    config.packetGuide!.presentation!.appearance = "theme";
    config.classReservation = { field: "job", label: "Job" };
    config.portraits = {
      field: "job",
      title: "Faces",
      gallery: [1],
      portraitPrefix: "test-",
      profiles: [{ name: "Pilot", portrait: 2 }]
    };
    const guide = resolveGuide(config);
    expect(guide.exclusive).toBe(true);
    expect(guide.books[0].profile.portrait).toBe(2);
    expect(
      renderToStaticMarkup(<PacketInvitation guide={guide} busy={false} label="Join" onStart={() => {}} />)
    ).toContain('data-appearance="theme"');
  });
  it("validates required entries and page references", () => {
    const config = definition();
    expect(resolveGuide().books[0].moves.map((m) => m.title)).toEqual(["Radar", "Scanner"]);
    config.steps[1].options![0].gear.shift();
    expect(resolveGuide(config)).toBeUndefined();
    expect(resolveGuide({ ...definition(), steps: definition().steps.slice(1) })).toBeUndefined();
  });
  it("checks the raw entry length and total grant size including fixed entries", () => {
    const config = definition();
    const gear = config.steps[1].options![0].gear;
    gear[0] = gear[0].padEnd(400, "x");
    expect(resolveGuide(config)).toBeDefined();
    gear[0] += "x";
    expect(resolveGuide(config)).toBeUndefined();
    gear[0] = "Badge";
    gear.splice(1, 2, ...Array.from({ length: 50 }, (_, i) => "Item " + i));
    const pilot = config.packetGuide!.presentation!.profiles[0];
    pilot.count = 49;
    expect(resolveGuide(config)).toBeDefined();
    pilot.count = 50;
    expect(resolveGuide(config)).toBeUndefined();
  });
  it("excludes self, drafts and empty portraits", () => {
    const guide = resolveGuide();
    expect(packetPortraitChoices(guide, "Echo")).toEqual([]);
    const person = { name: "Iris", id: 2, sheet: {}, portraitUrl: "/portrait" };
    expect(
      mirrorChoices(
        guide,
        [person, { ...person, id: 3 }, { ...person, id: 4, creation: {} }, { ...person, id: 5, portraitUrl: null }],
        2
      )
    ).toEqual([{ name: "Iris", id: 3, src: "/portrait", filename: "tdt-twin-3.webp" }]);
  });
  it("offers an existing character only when there is one to choose", () => {
    const props = {
      guide: resolveGuide(),
      label: "Join the fleet",
      busy: false,
      onStart: () => {},
      onDismiss: () => {}
    };
    const invitation = renderToStaticMarkup(<PacketInvitation {...props} />);
    expect(invitation).toContain("Join the fleet");
    expect(invitation).not.toContain("Choose an existing character");
    expect(renderToStaticMarkup(<PacketInvitation {...props} onChooseExisting={() => {}} />)).toContain(
      "Choose an existing character"
    );
  });
});
