import { compareRule, end, summary, inputs } from "./rule-comparisons.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { choices } from "./core-choices.mjs";
import * as api from "../../shared/src/index.ts";
const check = (op, args, fn) => compareRule("core." + op, args, fn);
const read = async (root, file) => JSON.parse(await readFile(path.join(root, file), "utf8"));
function weapons(def, sheet, catalogue) {
  const layout = def.lists.find((l) => l.key === "inventory");
  return sheet.inventory.slice(0, layout?.slots.length ?? 0).flatMap((label, index) => {
    if (!label?.trim()) return [];
    const detail = api.slotWeapon(sheet, "inventory", index);
    const item =
      catalogue.find((v) => v.label === label) ??
      catalogue.find((v) => v.name.toLowerCase() === label.trim().toLowerCase());
    const weapon = item ? api.mergeWeaponDetail(item, detail) : api.slotIsWeapon(label, detail, layout);
    const shooting = api.coreShootingTraits(label, weapon, item);
    if (!shooting) return [];
    const { startingShots, ...traits } = shooting;
    return [
      {
        index,
        label,
        ...traits,
        bulky: traits.bulky || !!item?.bulky,
        ammo: api.coreWeaponAmmo(detail, traits.singleShot, startingShots)
      }
    ];
  });
}
async function run(root) {
  const system = await read(root, "system.json"),
    d = system.coreHeroCreation;
  if (!d) return;
  const def = system.characterSheet;
  const items = (await read(root, "items.json")).lists.inventory ?? [];
  for (const item of items)
    await check("shooting", [item.label, item, item], () => api.coreShootingTraits(item.label, item, item));
  const size = def.lists.find((l) => l.key === "inventory").slots.length;
  for (let i = 0; i < items.length; i += size) {
    const list = items.slice(i, i + size);
    for (const mode of ["label", "name", "custom"]) {
      const sheet = { inventory: list.map((v) => (mode === "name" ? v.name.toUpperCase() : v.label)) };
      if (mode === "custom")
        sheet.inventoryWeapons = list.map((_, j) =>
          j % 2
            ? { traits: ["Accurate", "Jam", "Single Shot"], weapon: true, coreAmmo: { shots: 7 } }
            : { weapon: false }
        );
      await check("weapons", [def, sheet, list], () => weapons(def, sheet, list));
    }
  }
  const available = system.entryCatalogues.find((c) => c.fieldKey === "feats").options;
  const catalogue = d.feats
    .map((f) => available.find((v) => v.id === f.catalogueId))
    .filter(Boolean)
    .map((f) => ({ catalogueId: f.id, title: f.title, text: f.text }));
  const start = async (c) => {
    const role = d.roles.find((v) => v.id === c.role);
    const names = c.gear.map(({ choice, name }, i) => role?.gear[i]?.choices[choice]?.label ?? name);
    const filtered = items.filter((v) => names.some((n) => n === v.label || n?.toLowerCase() === v.name.toLowerCase()));
    return check("start", [d, c, def, filtered], () =>
      api.coreStartingSheet(
        d,
        c,
        (inventory) =>
          new Set(
            weapons(def, { inventory }, filtered)
              .filter((w) => !w.singleShot)
              .map((w) => w.index)
          )
      )
    );
  };
  let i = 0;
  for (const c of choices(d)) {
    await check("scores", [d, c], () => api.coreStartingScores(d, c.role, c.trope, c.tropeAttribute));
    const sheet = await start(c);
    if (!sheet) throw new Error("Generated allocation was invalid at " + i);
    if (i % 6 === 0) {
      await check("resources", [def, sheet], () => api.coreResourceCounts(def, sheet));
      const sample = {
        ...sheet,
        hurt: true,
        nervous: true,
        distracted: true,
        broken: i % 12 === 0,
        brawn: i % 12 === 0 ? "1" : true
      };
      const options = await check("options", [def, sample], () => api.coreRollOptions(def, sample));
      for (const { key } of [...options.attributes, { key: "absent" }]) {
        const args = [
          options,
          key,
          options.skills[i % options.skills.length].key,
          (i % 22) - 11,
          i % 12 === 0,
          i % 7,
          i % 18 === 0,
          i % 24 === 0
        ];
        await check("pool", args, () => api.coreHeroPool(...args));
      }
      const sheet2 = { ...sheet, advancements: i % 4 };
      const feat = catalogue.find(
        (f) => f.catalogueId !== d.youngFeat && !sheet.feats.some((v) => v.catalogueId === f.catalogueId)
      ).catalogueId;
      const skills = d.skills
        .map((f) => f.key)
        .filter((k) => sheet[k] < 3)
        .slice(0, 2);
      const swap = { index: 0, expected: sheet.feats[0].catalogueId, feat };
      for (const [milestone, choice, s] of [
        ["turning-point", { type: "advance", skills, feat }, sheet2],
        ["showdown", { type: "refine", remove: [], add: [], swap }, { ...sheet, advancements: 3 }],
        [
          "between-campaigns",
          { type: "campaign-change", identity: { field: "role", value: d.roles[0].id }, swap },
          sheet2
        ],
        [
          "showdown",
          { type: "refine", remove: [], add: [], swap: { ...swap, expected: "outdated" } },
          { ...sheet, advancements: 3 }
        ]
      ]) {
        const args = [d, s, milestone, choice, catalogue.filter((f) => f.catalogueId === feat)];
        await check("advance", args, () => api.coreAdvancementChange(...args));
      }
    }
    if (i % 15 === 0)
      for (const bad of [
        { role: "missing" },
        { freeSkills: ["missing", "missing"] },
        { roleFeats: [] },
        { tropeFeat: "missing" },
        { gear: [{ choice: 99 }] },
        { tropeAttribute: "missing" }
      ])
        await start({ ...c, ...bad });
    i++;
  }
  await check("conditions", [def], () => api.coreConditionFields(def));
}
try {
  for (const root of inputs) await run(root);
  for (let before = 0; before <= 12; before++)
    for (let points = 0; points <= 6; points++)
      for (const loss of [0, 1, 2, 3, 6, 12, 13])
        await check("grit", [before, points, loss], () => api.coreGritLoss(before, points, loss));
  for (let speed = 0; speed <= 6; speed++)
    for (const filled of [0, 1, 6, 9, 12, 18])
      for (const diff of [-3, -1, 0, 1, 2, 3])
        for (const erase of [true, false]) {
          await check("speed", [speed, filled, diff, erase], () => api.chaseSpeedChange(speed, filled, diff, erase));
        }
  for (const [key, value] of Object.entries(api.CORE_CHASE_SPECIALS)) await check("special", [key], () => value);
  for (const kind of api.CORE_DIFFICULTIES)
    for (let a = 1; a <= 7; a++)
      for (let b = 1; b <= 7; b++)
        for (const aid of [0, 1, 2]) {
          const result = { successes: [a, b].filter((count) => count > 1).map((count) => ({ count })) };
          if (aid === 0) {
            const target = {
              hpCurrent: 4,
              hpMax: 6,
              hotBoxes: [5, 1, 3, 4, 3, 6],
              hardToKill: a % 2 === 1,
              defense: kind
            };
            const budget = api.coreSuccessValue(result),
              combo = b % 3;
            await check("attack", [result, target, b, budget, combo], () =>
              api.coreAttackGrit(result, kind, b, 4, 6, target.hotBoxes, target.hardToKill, budget, combo)
            );
          }
          await check("difficulty", [result, kind, aid], () => {
            const assessment = api.assessCoreDifficulty(result, kind);
            const protectedResult = api.applyCoreProtection(assessment, aid);
            return {
              assessment,
              counter: api.coreCounterattackValue(protectedResult),
              protected: protectedResult,
              danger: api.assessCoreDanger(protectedResult),
              label: api.coreDifficultyLabel(kind),
              cost: api.coreDifficultyCost(kind),
              sets: api.coreDifficultySets(kind),
              requirement: api.coreRequirementCost(kind),
              value: api.coreSuccessValue(result),
              action: api.chaseActionChange(result)
            };
          });
        }
  for (const raw of [" 2    Basic", " critical", "EXTREME", "Impossible", "Hard", true, 42, null])
    await check("statblock", [raw], () => api.coreStatblockDifficulty(raw));
  for (const feat of [
    "cash-flow",
    "always-prepared",
    "ill-make-a-phone-call",
    "full-throttle",
    "combo",
    "punch-reload"
  ]) {
    for (const v of [
      null,
      "I’ll MAKE a phone call",
      "Full Throttle!",
      "id/core/feat/" + feat,
      { title: "Cash flow" },
      { title: "Combo", catalogueId: "other" }
    ]) {
      const sheet = { feats: [v] };
      await check("feat", [sheet, feat], () => api.hasCoreHeroFeat(sheet, feat));
    }
  }
  for (const range of [
    "Melee +1G Close X Medium −3 Long +0",
    "melee 0 g close x",
    "Medium 11G",
    "Melee +0 Long 2 G",
    "Close +2G",
    "Unspecified"
  ]) {
    for (const traits of [
      [],
      ["single shot"],
      ["Short Range", "Accurate", "Two-handed"],
      ["rapid fire", "Bulky", "Precision Shot", "Explosive"]
    ]) {
      const w = { weapon: true, traits, range };
      const label = "Example";
      const spec = await check("shooting", [label, w], () => api.coreShootingTraits(label, w));
      if (spec)
        for (const distance of [undefined, ...api.CORE_COMBAT_RANGES])
          for (const carefree of [undefined, ...api.CORE_CAREFREE_WEAPONS]) {
            const args = [spec, distance, carefree];
            await check("range", args, () => ({
              auto: api.coreMayUseFullAuto(...args),
              shot: api.coreShotRange(...args)
            }));
          }
    }
  }
} finally {
  end();
}
await summary("Core creation, advancement, gear, damage, chase and resources");
