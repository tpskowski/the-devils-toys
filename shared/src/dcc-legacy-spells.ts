// Compatibility for advancement packages installed before play.spells existed.
// An explicit declaration replaces these defaults in full, including empty maps.
import type { PlayRules } from "./dcc-advancement.js";
import type { EffectActions, MercurialState } from "./dcc-mercurial-actions.js";
import { arcaneFumbleEffect } from "./dcc-spell-entries.js";

const durations: Record<number, [number, string]> = {
  4: [3, "Stamina lost before spellburn"],
  7: [4, "Rounds with −2 to rolls"],
  12: [4, "Rounds with −4 to spell checks"],
  16: [4, "Rounds of primitive behavior"],
  25: [14, "Rounds the animals flee"],
  36: [4, "Rounds unable to speak"],
  67: [4, "Rounds outlined in fire"],
  69: [4, "Rounds transparent"],
  70: [3, "Repeat castings after an exact successful prediction"],
  71: [6, "Rounds until the worms turn to ash"],
  79: [4, "Damage absorbed from this physical hit"],
  86: [3, "Rounds the twin remains"],
  95: [4, "Rounds with +4 to other spell checks"]
};
const actions: Record<number, string[]> = {
  11: ["Check the rift"],
  14: ["Caster’s Fortitude save"],
  17: ["Check for an extraplanar visitor"],
  18: ["Summon swarm"],
  19: ["Check for spell loss", "Damage if the affected caster lacks an eligible spell"],
  20: ["Check a torch"],
  23: ["Sacrifice damage"],
  24: ["Light distortion"],
  26: ["Sound"],
  28: ["Growth"],
  29: ["Affected creature’s morale check"],
  30: ["Caster’s Will save"],
  31: ["Attention"],
  32: ["Determine casting condition"],
  37: ["Material"],
  38: ["Determine action die"],
  64: ["Check Luck change"],
  68: ["Create mirror images"],
  73: ["Add the karmic roll", "Subtract the karmic roll"],
  74: ["Damage to vegetation"],
  75: ["Release the proxy spell"],
  77: ["Observer’s Will save"],
  80: ["Summon duplicates"],
  81: ["Appearance"],
  84: ["Resolve burst on successful casting"],
  87: ["Check for disappearance"],
  88: ["Affected creature’s Reflex save", "Affected creature’s Fortitude save"],
  89: ["Phase duration"],
  90: ["Weather and duration"],
  91: ["Healing within 15 feet"],
  92: ["Ally’s attack", "Damage on a hit"],
  93: ["Roll a random spell element twice"],
  97: ["Drain damage"]
};

export const legacyActions: EffectActions = {};
for (const [score, [, label]] of Object.entries(durations)) legacyActions[score] = [{ label, steps: [] }];
for (const [score, labels] of Object.entries(actions)) {
  const targets: Record<string, string[]> = { 29: ["morale"], 77: ["Will"], 88: ["Reflex", "Fortitude"] };
  legacyActions[score] = labels.map((label, i) => ({ label, target: targets[score]?.[i], steps: [] }));
}

const legacySpells: PlayRules["spells"] = {
  actions: legacyActions,
  reverseForms: {
    Enlarge: "Reduce",
    Mending: "Tear",
    "Read Magic": "Obfuscate Magic",
    "Turn to Stone": "Turn to Flesh",
    "Detect Evil": "Detect Good",
    "Protection from Evil": "Protection from Good"
  },
  patrons: [
    { patron: "Bobugbubilz", spells: ["Tadpole Transformation", "Glorious Mire", "Bottomfeeder Bond"] },
    { patron: "Azi Dahaka", spells: ["Snake Trick", "Kith of the Hydra", "Reap the Whirlwind"] },
    { patron: "Sezrekan", spells: ["Sequester", "Shield Maiden", "Phylactery of the Soul"] },
    { patron: "The King of Elfland", spells: ["Forest Walk", "Warhorn of Elfland", "The Dreaming"] },
    { patron: "The Three Fates", spells: ["Blade of Atropos", "Curse of Moirae", "Warp & Weft"] }
  ],
  descriptions: {
    Mending: "Repair a damaged object.",
    Tear: "Cause minor defects in an object. It gets a Fortitude save.",
    Enlarge: "Increase a creature’s or object’s size.",
    Reduce: "Shrink a creature or object.",
    "Read Magic": "Decipher magical writing.",
    "Obfuscate Magic": "Make magical writing illegible.",
    "Turn to Stone": "Turn a living being to stone.",
    "Turn to Flesh": "Restore a petrified being to flesh.",
    "Detect Evil": "Sense emanations of evil.",
    "Detect Good": "Sense emanations of good.",
    "Protection from Evil": "Ward against evil.",
    "Protection from Good": "Ward against good."
  },
  books: { arcane: "wizard", divine: "cleric" },
  targets: { blessing: ["self", "ally", "object"] },
  studyBase: 10,
  studySides: 20,
  studyWeeks: 1,
  swapDivisor: 2,
  burnCritical: 20,
  extraThreshold: 99,
  extraHigh: 100,
  extraDice: [4, 20],
  extraRolls: 2,
  burnHelp: [
    "Each point of Strength, Agility, or Stamina spent adds +1 to the check. Spending 20 on the check counts as a natural 20.",
    "For a lost spell, pay its level first. Only the remaining points increase the check.",
    "Recover one point per day without spellburn. A natural 1 also costs one point permanently."
  ],
  studyHelp: "Study for a week per spell level, then roll a check against 10 plus the spell level.",
  grantHelp: "Choose the spells granted by your patron.",
  splitDie: 35,
  karma: 73,
  loss: 19,
  persistentCondition: 32,
  burst: 84,
  variableDie: 38,
  dispel: 30,
  randomElement: 93,
  minimumBurn: {
    "chill touch": 1,
    "find familiar": 10,
    "invoke patron": 1,
    "ray of enfeeblement": 1,
    "demon summoning": 1,
    "eldritch hound": 1
  },
  borrowedPenalty: -2,
  borrowedLossMax: 11,
  borrowedFumble: ["major corruption", "misfire"],
  fumbleTrigger: "roll 1d6 modified by Luck",
  fumbleSides: 6,
  fumbleHeadings: ["Corruption", "Misfire"],
  failedBurn: "Failed spellburn: also lose one ability point permanently. Resolve the permanent loss with the judge.",
  burstEnd: 4,
  burstEndLabel: "Cloud of ash",
  dieShifts: { 2: -2, 5: -1, 96: 1, 98: 2 },
  dispelledDice: { 30: 24 },
  reverseSteps: -1,
  disapprovalSides: 4,
  criticalFace: 20,
  fumbleFace: 1
};

export function spellSettings(play?: PlayRules) {
  return play?.spells ?? legacySpells;
}

export function resolveLegacyMercurial(
  score: number,
  option: number,
  rules: string,
  rank: number,
  sheet: Record<string, unknown>,
  state: MercurialState,
  targetBonus: number,
  expression: string,
  draw: (expression: string) => number
) {
  const lines: string[] = [];
  const next = { ...state };
  let spellLost: boolean | undefined;
  let actionDie: number | undefined, adjustment: number | undefined;
  function roll(label: string, sides: number, count = 1, bonus = 0) {
    const formula = count + "d" + sides + (bonus ? (bonus > 0 ? "+" : "") + bonus : "");
    const total = draw(formula);
    lines.push(label + " (" + formula + ") = " + total);
    return total;
  }
  function entry(value: number) {
    lines.push(arcaneFumbleEffect(rules, value) ?? "See effect " + value + " in the rules.");
  }
  function chance(percent: number) {
    return roll("Chance " + percent + "%", 100) <= percent;
  }
  function save(label: string, dc: number, bonus: number) {
    const die = roll(label, 20);
    const passed = die + bonus >= dc;
    lines.push(die + bonus + " vs DC " + dc + (passed ? " · Pass" : " · Fail"));
    return { die, passed };
  }
  const duration = durations[score];
  if (duration) roll(duration[1], duration[0]);
  else
    switch (score) {
      case 11:
        next.rifts = (state.rifts ?? 0) + 1;
        if (chance(Math.min(100, next.rifts))) entry(roll("Visitor’s intent", 3));
        else lines.push("Nothing crosses the rift.");
        break;
      case 14:
        if (!save("Fortitude", 5 + rank, Number(sheet.fortitudeSave) || 0).passed)
          lines.push("Sleep for " + rank + " day(s).");
        break;
      case 17:
        if (chance(rank)) entry(roll("Visitor", 7));
        else lines.push("No visitor.");
        break;
      case 18:
        roll("Rounds until arrival", 4);
        roll("Rounds the swarm persists", 10);
        break;
      case 19:
        if (option) roll("Damage", 6, 1, rank);
        else {
          spellLost = chance(50);
          if (!spellLost) lines.push("No spell lost.");
          else
            lines.push(
              (roll("Affected caster", 4) <= 3 ? "The wizard" : "The closest other caster") +
                " loses an equal-level spell for the day, or takes damage if none is available."
            );
        }
        break;
      case 20:
        lines.push(chance(50) ? "Torch goes out." : "Torch stays lit.");
        break;
      case 23:
        roll("Damage to caster or willing substitute", 4, 1, rank);
        break;
      case 24: {
        const result = roll("Distortion", 6);
        entry(result);
        if (result >= 4) roll("Rounds", 4);
        break;
      }
      case 26:
      case 28:
      case 31:
      case 37:
      case 81:
        entry(roll("Manifestation", score === 31 ? 4 : 6));
        break;
      case 29:
        lines.push(save("Morale", 11, targetBonus).passed ? "Holds ground." : "Flees.");
        break;
      case 30: {
        const result = save("Will", 13, Number(sheet.willSave) || 0);
        if (!result.passed) roll("Rounds of hallucinations", 3);
        else if (result.die === 20) {
          next.dispelled = true;
          lines.push("Hallucinations dispelled. Future checks use d24.");
        }
        break;
      }
      case 32:
        next.condition = state.condition ?? roll("Casting condition", 10);
        entry(next.condition);
        break;
      case 38: {
        const face = roll("Patron’s choice", 6);
        actionDie = face <= 2 ? 16 : face <= 4 ? 20 : face === 5 ? 24 : 30;
        lines.push("Cast with d" + actionDie + ".");
        break;
      }
      case 64:
        if (chance(10 * roll("Chance in tens of percent", 6))) {
          const gain = chance(50);
          roll(gain ? "Luck gained" : "Luck lost", 3);
        } else lines.push("Luck unchanged.");
        break;
      case 68:
        roll("Images and temporary Personality loss", 4, 1, 1);
        roll("Rounds until dispelled", 6, 1, 1);
        break;
      case 73:
        adjustment = roll("Spell check modifier magnitude", 5) * (option ? -1 : 1);
        lines.push("Reverse the sign on the next casting.");
        break;
      case 74:
        roll("Vegetative creature damage", 14, rank);
        break;
      case 75:
        roll("Rounds until automatic release", 4, 1, rank);
        break;
      case 77:
        if (!save("Will", 10, targetBonus).passed) roll("Rounds entranced", 3);
        break;
      case 80:
        roll("Duplicates", 7, 1, 1);
        lines.push(chance(rank) ? "Original caster is replaced." : "Original caster remains.");
        break;
      case 84: {
        next.burst = state.burst ?? roll("Spell’s burst type", 6);
        const kind = next.burst >= 5 ? roll("Burst this casting", 4) : next.burst;
        entry(kind);
        if (kind < 4) roll("Damage", kind === 3 ? 4 : 6);
        break;
      }
      case 87:
        lines.push(chance(rank) ? "Caster does not return." : "Caster returns.");
        break;
      case 88: {
        const result = save(
          option ? "Fortitude" : "Reflex",
          10 + (Number(sheet.intelligenceModifier) || 0),
          targetBonus
        );
        if (!result.passed) {
          if (option) roll("Damage", 3);
          else lines.push("Falls prone.");
        }
        break;
      }
      case 89:
        roll("Rounds out of phase", 6, 1, rank);
        break;
      case 90: {
        const weather = roll("Weather", 7);
        entry(weather);
        roll(
          ["Years", "Years", "Weeks", "Hours", "Weeks", "Days", "Years"][weather - 1],
          [12, 3, 20, 100, 7, 20, 100][weather - 1]
        );
        break;
      }
      case 91:
        roll("Hit points healed", 6, rank);
        break;
      case 92:
        if (option) roll("Damage", 4);
        else roll("Attack", 20, 1, 2);
        break;
      case 93:
        for (let i = 1; i <= 2; i++) lines.push("Choice " + i + " (" + expression + ") = " + draw(expression));
        break;
      case 97: {
        const damage = roll("Damage to nearest other creature", 6, rank);
        lines.push("Add +1 to the check for every 2 HP actually lost (up to +" + Math.floor(damage / 2) + ").");
        break;
      }
    }
  return { lines, next, actionDie, adjustment, spellLost };
}
