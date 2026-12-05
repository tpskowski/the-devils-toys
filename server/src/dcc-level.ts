import {
  dccAbilities,
  dccAbilityModifier,
  dccCurrentLevel,
  dccInteger,
  dccSheetModifier,
  occupationAncestry,
  type DccAdvancement,
  type DccClassRow,
  type DccLevelChoices
} from "@devils-toys/shared";

type Sheet = Record<string, unknown>;
const blank = (value: unknown) => value == null || value === "";
const sameText = (a: unknown, b: unknown) =>
  String(a ?? "")
    .trim()
    .toLowerCase() ===
  String(b ?? "")
    .trim()
    .toLowerCase();
const label = (key: string) => key.replace(/[A-Z]/g, (c) => " " + c.toLowerCase());

export function advanceDcc(
  rules: DccAdvancement,
  sheet: Sheet,
  choice: DccLevelChoices,
  gm: boolean,
  roll: (sides: number) => number
) {
  const cls = choice.class;
  const promotion = rules.classes[cls].promotion;
  const level = dccCurrentLevel(sheet) ?? (blank(sheet.level) ? choice.currentLevel : undefined);
  if (level == null || level < 0 || level >= rules.xp.length)
    throw new Error(`Enter the current level (0–${rules.xp.length - 1}) before advancing.`);
  if (level === 0 && !blank(sheet.class) && sheet.class !== "zero" && blank(sheet.level))
    throw new Error(`A class sheet needs its current class level (1–${rules.xp.length - 1}).`);
  if (level > 0 && sheet.class !== cls) throw new Error("Advance in the character’s current class.");
  if (!level) {
    const race = occupationAncestry(rules, sheet.occupation) ?? choice.ancestry;
    if (!race || race !== promotion.ancestry)
      throw new Error("Choose the class allowed by the funnel occupation or confirm the ancestry.");
  }
  const xp = blank(sheet.xp) ? 0 : dccInteger(sheet.xp);
  if (xp == null || xp < 0) throw new Error("Correct the XP total on the sheet.");
  if (choice.survivor && (!rules.creation.survivorPromotion || !gm || level !== 0 || xp >= rules.xp[0]))
    throw new Error("Only the judge can promote a first-adventure survivor below the threshold.");
  if (!choice.survivor && xp < rules.xp[level]) throw new Error("The next XP threshold has not been reached.");
  if (
    Object.keys(rules.creation.alignmentDescriptions).some((a) => sameText(sheet.alignment, a)) &&
    !sameText(sheet.alignment, choice.alignment)
  )
    throw new Error("Use the character’s recorded alignment.");
  const alignment = choice.alignment;
  const definition = rules.classes[cls];
  const row = definition.rows[level];
  const prior = definition.rows[level - 1];
  const next = level + 1;
  const notes = [...(promotion.notes ?? []), ...((level ? promotion.laterNotes : promotion.firstLevelNotes) ?? [])];
  const patch: Sheet = { class: cls, level: next, alignment };
  if (choice.survivor) patch.xp = rules.xp[0];
  const appRoll = roll(definition.hitDie);
  const hpRoll = choice.hpRoll ?? appRoll;
  if (!Number.isInteger(hpRoll) || hpRoll < 1 || hpRoll > definition.hitDie)
    throw new Error("Enter a physical HP roll from 1 to " + definition.hitDie + ".");
  const current = dccInteger(sheet.hpCurrent),
    max = dccInteger(sheet.hpMax);
  if (max == null || current == null) throw new Error("Enter current and maximum HP on the sheet before advancing.");
  function ability(key: (typeof dccAbilities)[number]) {
    const n = dccSheetModifier(sheet, key, rules.modifiers);
    if (n == null) throw new Error("Enter the " + key + " score or modifier on the sheet.");
    return n;
  }
  function birth(key: string) {
    const names = rules.creation.augurNames[key] ?? [];
    if (
      !names.some((name) =>
        String(sheet.luckyRoll ?? "")
          .toLowerCase()
          .includes(name)
      )
    )
      return 0;
    const fixed = dccInteger(sheet.birthAugurModifier) ?? dccAbilityModifier(sheet.startingLuck, rules.modifiers);
    if (fixed == null) throw new Error("Enter the original birth augur modifier on the sheet.");
    return fixed;
  }
  const statBonus = (key: string) => {
    const stat = rules.creation.statAbilities[key];
    return stat ? ability(stat) : 0;
  };
  const stamina = statBonus("hp");
  const augur = birth("hp");
  const hpGain = Math.max(rules.creation.minimumHpGain, hpRoll + stamina + augur);
  patch.hpCurrent = current + hpGain;
  patch.hpMax = max + hpGain;
  function keep(key: string, standard: unknown) {
    notes.push("Kept handwritten " + label(key) + " (“" + String(sheet[key]) + "”). Class value: " + standard + ".");
  }
  // A saved total already includes its ability, birth augur and any house adjustment.
  function bonus(key: string, after: number, before = 0, base: () => number = () => 0) {
    if (blank(sheet[key])) patch[key] = base() + after;
    else {
      const existing = dccInteger(sheet[key]);
      if (existing === undefined) keep(key, after);
      else patch[key] = existing + after - before;
    }
  }
  function standard(key: string, after: string, before?: string) {
    if (blank(sheet[key]) || sameText(sheet[key], before) || sameText(sheet[key], after)) patch[key] = after;
    else keep(key, after);
  }
  bonus("reflexSave", row.reflexSave, prior?.reflexSave, () => statBonus("reflexSave") + birth("reflexSave"));
  bonus(
    "fortitudeSave",
    row.fortitudeSave,
    prior?.fortitudeSave,
    () => statBonus("fortitudeSave") + birth("fortitudeSave")
  );
  bonus("willSave", row.willSave, prior?.willSave, () => statBonus("willSave") + birth("willSave"));
  standard("criticalDie", row.criticalDie, prior?.criticalDie ?? rules.creation.baseCombat.criticalDie);
  standard("criticalTable", row.criticalTable, prior?.criticalTable ?? rules.creation.baseCombat.criticalTable);
  standard("actionDice", row.actionDice, prior?.actionDice ?? rules.creation.baseCombat.actionDice);
  const deed = row.attack.includes("d");
  if (deed) {
    standard("deedDie", row.attack.slice(1), prior?.attack.slice(1));
    standard("attack", row.attack, prior?.attack ?? (dccInteger(sheet.attack) === 0 ? String(sheet.attack) : "+0"));
  } else {
    const after = Number(row.attack),
      before = Number(prior?.attack ?? 0);
    bonus("attack", after, before);
    bonus("meleeAttack", after, before, () => statBonus("meleeAttack") + birth("meleeAttack"));
    bonus("missileAttack", after, before, () => statBonus("missileAttack") + birth("missileAttack"));
  }
  const titles = definition.titles[alignment];
  if (next <= titles.length && (blank(sheet.title) || (level > 0 && sameText(sheet.title, titles[level - 1]))))
    patch.title = titles[level];
  else if (next <= titles.length) notes.push("Suggested title: " + titles[level] + ". Your title is retained.");
  else if (next > titles.length && choice.title) patch.title = choice.title;
  if (row.criticalThreatRange) {
    standard("criticalThreatRange", row.criticalThreatRange!, prior?.criticalThreatRange);
  }
  if (promotion.initiativePerLevel) {
    bonus("initiative", next, level, () => statBonus("initiative") + birth("initiative"));
    bonus("initiativeBonus", next, level);
  }
  if (!level && promotion.luckyWeapon) {
    if (!choice.luckyWeapon?.trim()) throw new Error("Choose a specific lucky weapon, such as a longsword.");
    patch.luckyWeapon = choice.luckyWeapon.trim();
    patch.fixedLuck = ability("luck");
  }
  if (promotion.shieldBash) {
    if (!level) standard("shieldBashActionDie", promotion.shieldBash);
  }
  if (promotion.nightlyLuck) bonus("nightlyLuck", next, level);
  if (row.stealth !== undefined) {
    bonus("stealth", row.stealth!, prior?.stealth);
  }
  if (row.luckDie) {
    standard("luckDie", row.luckDie!, prior?.luckDie);
    for (const [key, values] of Object.entries(rules.skills[alignment])) {
      if (typeof values[level] === "string") {
        standard(key, String(values[level]), level ? String(values[level - 1]) : undefined);
      } else {
        const stat = rules.creation.skillAbilities[key];
        const mod = () => (stat ? ability(stat) : 0) + birth(key);
        bonus(key, Number(values[level]), level ? Number(values[level - 1]) : 0, mod);
      }
    }
  }
  if (!level && (promotion.language || promotion.languageRolls)) {
    const original = String(sheet.languages ?? "").trim();
    const known = new Set(
      original
        .split(/[,;\n]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    );
    const additions: string[] = [];
    const add = (s: string) => {
      if (!known.has(s.toLowerCase())) {
        known.add(s.toLowerCase());
        additions.push(s);
      }
    };
    if (promotion.language) add(promotion.language);
    if (promotion.languageRolls) {
      const intelligence = dccInteger(sheet.intelligence);
      if (intelligence == null) throw new Error("Enter Intelligence to determine promotion languages.");
      if (intelligence >= rules.creation.languageMinimum) {
        const count = promotion.languageRolls === "modifier" ? Math.max(0, ability("intelligence")) : 1;
        add(rules.creation.commonLanguage);
        const nativeLanguage = rules.creation.ancestries[promotion.ancestry].language;
        if (nativeLanguage) add(nativeLanguage);
        for (let i = 0; i < count; i++) {
          const pool = Object.entries(rules.languages[cls as keyof typeof rules.languages]).flatMap(
            ([language, weight]) => {
              const name = language === "Alignment tongue" ? rules.creation.tongues[alignment] : language;
              return known.has(name.toLowerCase()) ? [] : Array<string>(weight).fill(name);
            }
          );
          if (!pool.length) break;
          add(pool[roll(pool.length) - 1]);
        }
      } else notes.push(rules.creation.notes.lowIntelligence);
    }
    if (additions.length) patch.languages = [original, ...additions].filter(Boolean).join(", ");
  }
  let spells: string[] = [];
  let study: string[][] = [];
  if (promotion.castingAbility) {
    const divine = Boolean(row.divineSpells);
    const stat = promotion.castingAbility;
    const limits = rules.magic[(dccInteger(sheet[stat]) ?? 0) - 3];
    if (!limits) throw new Error("Enter a " + stat + " score from 3 to 18 to use Table 1-1.");
    const maxLevel = (r: DccClassRow) =>
      Math.min(limits.maximum, divine ? r.divineSpells!.filter(Boolean).length : r.maxSpellLevel!);
    const capacity = (r: DccClassRow) => (limits.maximum ? Math.max(1, r.spellCapacity! + limits.extra) : 0);
    bonus("casterLevel", next, level);
    bonus(
      divine ? "spellCheck" : "baseSpellCheck",
      next,
      level,
      () => ability(stat) + birth("spellCheck") + (dccInteger(patch.casterLevel) ?? next) - next
    );
    patch.maxSpellLevel = maxLevel(row);
    let startingCount: number;
    if (divine) {
      const slots = (r: DccClassRow) => r.divineSpells!.map((n, i) => (i < limits.maximum ? n : 0));
      const after = slots(row);
      if (prior && !blank(sheet.divineSpells)) {
        const saved = String(sheet.divineSpells).split("/").map(dccInteger);
        if (saved.length === after.length && saved.every((x) => x !== undefined))
          patch.divineSpells = after
            .map((v, i) => (i >= limits.maximum ? 0 : Math.max(0, saved[i]! + v - slots(prior)[i])))
            .join(" / ");
        else keep("divineSpells", after.join(" / "));
      } else patch.divineSpells = after.join(" / ");
      startingCount = after[0];
      const faith = rules.deities[alignment];
      if (!level) {
        if (!choice.deity || !faith.names.includes(choice.deity))
          throw new Error("Choose a deity matching your alignment.");
        patch.deity = choice.deity;
        patch.weaponTraining = faith.weapons;
        if (blank(sheet.disapprovalRange)) patch.disapprovalRange = "1";
      }
      notes.push(rules.creation.notes.divine + " " + faith.weapons);
    } else {
      startingCount = capacity(row);
      bonus("spellCapacity", startingCount, prior ? capacity(prior) : 0);
      if (!limits.maximum) patch.spellCapacity = 0;
    }
    const [bond, invoke] = rules.creation.pairedSpells;
    const existing = sheet.spells ?? [];
    if (!Array.isArray(existing)) {
      if (!level) throw new Error("Review the handwritten spell list in the pencil editor before promotion.");
    } else {
      const names = existing.map((e) => String(typeof e === "string" ? e : (e?.title ?? "")));
      const all = [...existing];
      const has = (name: string) => names.some((n) => sameText(n, name));
      const add = (title: string) => {
        if (has(title)) return;
        const text = divine
          ? rules.creation.spellNotes.divine
          : rules.creation.spellNotes.arcane +
            " " +
            (roll(rules.creation.mercurial.sides) + rules.creation.mercurial.luckMultiplier * ability("luck"));
        all.push({ title, text });
        names.push(title);
      };
      if (!level) {
        if (promotion.freePatronPair) {
          add(bond);
          add(invoke);
        }
        // A wizard's paired patron spells occupy one slot. Elves receive the pair in addition.
        const occupied = () =>
          names.length -
          (promotion.freePatronPair
            ? Number(has(bond)) + Number(has(invoke))
            : !divine && has(bond) && has(invoke)
              ? 1
              : 0);
        if (divine && choice.divineGrants) {
          if (choice.divineGrants.length > Math.max(0, startingCount - occupied()))
            throw new Error("The deity’s grants exceed available first-level capacity.");
          choice.divineGrants.forEach(add);
        } else
          while (occupied() < startingCount) {
            const pool = (divine ? rules.clericSpells : rules.arcaneSpells[0]).filter(
              (n) => !has(n) && (n !== rules.creation.dependentSpell || has(bond))
            );
            if (!pool.length) break;
            const selected = pool[roll(pool.length) - 1];
            add(selected);
            if (!divine && [invoke, bond].includes(selected)) {
              add(bond);
              add(invoke);
            }
          }
        if (all.length !== existing.length) patch.spells = all;
        if (promotion.luckySpell && choice.luckySpell) {
          if (!has(choice.luckySpell)) throw new Error("Choose a lucky spell from the reviewed spell list.");
          patch.luckyFirstLevelSpell = choice.luckySpell;
          patch.fixedLuck = ability("luck");
        }
      }
      spells = names;
      if (!divine && level) {
        study = rules.arcaneSpells
          .slice(0, maxLevel(row))
          .map((namesAtLevel) =>
            namesAtLevel.filter((name) => !has(name) && (name !== rules.creation.dependentSpell || has(bond)))
          );
        const patronSlots = promotion.freePatronPair
          ? Number(has(bond)) + Number(has(invoke))
          : Number(has(bond) && has(invoke));
        notes.push(
          "Open spell capacity: " +
            Math.max(0, Number(patch.spellCapacity ?? startingCount) - names.length + patronSlots) +
            "."
        );
      }
    }
  }
  return { patch, notes, spells, study, level: next, hpRoll, hpGain, stamina, augur };
}
