// Declarative test data built from the public Toybox fixture and field names
// used in the public rule helpers. Never read any installed or external book.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { copyToybox } from "./toybox.mjs";

export async function createCore(root) {
  // Several public server paths require this exact id. Tests run in
  // separate disposable instances even when a local system is supplied.
  const s = await copyToybox(root, "outgunned", "Synthetic Core");
  s.dice.matchingPool = "directors-cut";
  s.optionalRules.push({
    id: "test-combat",
    feature: "core-combat-rolls",
    label: "Combat",
    hint: "Permit attacks",
    default: true
  });
  const sound = "test";
  s.sounds = [
    {
      id: sound,
      file: "silence.wav",
      title: "Sample",
      attribution: "Fixture",
      license: "CC0",
      sourceUrl: "https://example.org/audio",
      licenseUrl: "https://example.org/terms"
    }
  ];
  await mkdir(path.join(root, "sounds"), { recursive: true });
  // Eight silence samples at 8 kHz. Both hosts validate this declared file.
  await writeFile(
    path.join(root, "sounds/silence.wav"),
    Buffer.from(
      "524946462c00000057415645666d74201000000001000100401f0000401f00000100080064617461080000008080808080808080",
      "hex"
    )
  );
  const sheet = s.characterSheet;
  const ids = ["brawn", "nerves", "smooth", "focus", "crime"];
  const keys = [
    "fight",
    "endure",
    "lift",
    "jump",
    "shoot",
    "cool",
    "dexterity",
    "drive",
    "charm",
    "sing",
    "lead",
    "act",
    "heal",
    "fix",
    "smarts",
    "spot",
    "streetwise",
    "trick",
    "case",
    "slip"
  ];
  const make = (key, kind = "text") => ({ key, label: key, kind });
  const num = (key, defaultValue = 0) => ({ ...make(key, "number"), defaultValue });
  function section(id, fields) {
    sheet.sections.push({ id, label: id, fields });
  }
  for (const [i, id] of ids.entries()) section(id, [num(id, 2), ...keys.slice(i * 4, i * 4 + 4).map((k) => num(k, 1))]);
  const bar = (key, max, props = {}) => ({ ...num(key), meter: { max, shape: "circle", ...props } });
  section("resources", [
    bar("gritLost", 12),
    bar("adrenaline", 6),
    bar("spotlight", 3),
    bar("cash", 5),
    bar("advancements", 3),
    bar("lethalBullets", 6, {
      presentation: "cylinder",
      check: {
        label: "Check",
        sides: 6,
        successLabel: "OK",
        failureLabel: "Failed",
        successSound: sound,
        failureSound: sound
      }
    })
  ]);
  s.groupPage = {
    sections: [],
    groupAssets: [{ kind: "ride", label: "Rides", singularLabel: "Ride", sheet: { sections: [], lists: [] } }]
  };
  section("personal-ride", [
    make("ride.name"),
    make("ride.speed", "number"),
    make("ride.armor-lost", "number"),
    make("ride.armor-capacity", "number"),
    make("ride.type.car", "checkbox")
  ]);
  section(
    "conditions",
    ["hurt", "confused", "nervous", "like-a-fool", "distracted", "scared", "broken", "left-for-dead"].map((k) =>
      make(k, "checkbox")
    )
  );
  section("identity", [
    ...["role", "trope", "age", "job", "flaw", "catchphrase", "experience"].map((k) => make(k)),
    make("feats", "entries")
  ]);
  sheet.layout = {
    kind: "folio",
    title: "Sample",
    identity: "identity",
    stats: ids,
    main: ["resources", "conditions", "vitals", "abilities"],
    aside: ["details", "personal-ride"]
  };
  sheet.lists[0].slots = Array.from({ length: 12 }, (_, i) => String(i + 1));
  const labels = [
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
    "g",
    "h",
    "i",
    "j",
    "k",
    "cash-flow",
    "always-prepared",
    "ill-make-a-phone-call"
  ];
  const options = labels.map((key, i) => ({ id: "toybox/core/feat/" + key, title: "Test " + i, text: "Sample " + i }));
  s.entryCatalogues = [{ fieldKey: "feats", options }];
  const feats = options.map(({ id }) => id);
  const title = (key) => ({ key, label: key });
  s.coreHeroCreation = {
    attributes: ids.map(title),
    skills: keys.map(title),
    youngFeat: feats[10],
    feats: options.map(({ id, title }) => ({ catalogueId: id, title })),
    roles: ids.slice(0, 3).map((k, i) => ({
      id: "role-" + k,
      label: "Job " + i,
      attributes: [k],
      skills: keys.slice(i, i + 10),
      feats: feats.slice(0, 6),
      gear: [{ label: "Test", choices: [{ label: "Compass" }, { label: "Key", nameRequired: true }] }]
    })),
    tropes: [{ id: "test", label: "Test", attributes: ids.slice(3), skills: keys.slice(-8), feats: feats.slice(6, 10) }]
  };
  await writeFile(path.join(root, "system.json"), JSON.stringify(s));
  return root;
}
