// Test-only mapping of legacy semantic checks to their native equivalents.
import { z } from "zod";
import { gameSystemSchema } from "../../../server/src/system-schema.js";
import { retiredThemes } from "../../../server/src/retired-themes.js";
import { manifestSchema, listingSchema } from "../../../server/src/theme-manifest.js";
import { storedSetSchema } from "../../../server/src/table-schema.js";
import { compileShapes } from "./inputs.js";

export function compileDefinitions() {
  const effects = new Map<z.ZodTypeAny, string>();
  function named<S extends z.ZodTypeAny>(s: z.ZodEffects<S>, name: string): S {
    if (!(s instanceof z.ZodEffects) || s._def.effect.type !== (name === "retiredTheme" ? "transform" : "refinement"))
      throw Error("Update native definition check for " + name);
    effects.set(s, name);
    return s.innerType();
  }
  named(storedSetSchema.shape.tables.element, "storedRows");
  const s = gameSystemSchema.shape;
  named(s.defaultTheme, "retiredTheme");
  named(s.sounds.unwrap(), "uniqueIds");
  named(named(s.optionalRules.unwrap(), "uniqueIds").element, "requiredRule");
  const dice = s.dice3d.unwrap().shape;
  named(named(dice.dice.unwrap(), "uniqueIds").element, "customDie");
  named(dice.presentation.unwrap().shape.shapes.unwrap().options[1], "unique");
  const steps = named(s.characterCreation.unwrap(), "creation").shape.steps.element;
  const table = steps.options.find((op) => op.shape.kind.value === "roll-table");
  if (!table || !("tables" in table.shape)) throw Error("Missing creation roll schema");
  const rolls = named(table.shape.tables.element, "column");
  const position = named(rolls, "position");
  const target = named(position, "table");
  named(target, "choose");

  const dcc = named(s.dccAdvancement.unwrap(), "advancement").shape;
  const play = dcc.play.unwrap().shape;
  named(play.checks.shape.base, "dieSides");
  named(play.spells.shape.borrowedFumble, "borrowed");
  const action = play.spells.shape.actions.valueSchema.element.shape.steps.element;
  named(named(action, "bounds"), "roll");
  const check = named(named(s.dice.shape.skillCheck.unwrap(), "tierThreshold"), "resultCoverage").shape;
  named(check.modifierLimits.unwrap(), "modifierLimits");
  named(check.results.unwrap().element, "resultBounds");
  named(s.dice.shape.results.unwrap().element, "resultBounds");
  named(s.dice.shape.sheetRolls.unwrap(), "uniqueIds");
  named(check.tiers.unwrap().shape.modifierLimits.unwrap(), "modifierLimits");
  const combat = named(named(dcc.combat.unwrap(), "maneuverTable"), "combat").shape;
  named(combat.maneuver.unwrap().shape.dialog.unwrap(), "dialog");
  named(named(combat.dice, "ascending").element, "dieSides");
  named(combat.equipmentAttacks.unwrap().valueSchema.shape.sides, "dieSides");
  named(combat.twoWeaponFighting.unwrap().shape.bands, "agility");
  named(combat.mightyDeeds.unwrap().element, "context");
  named(dcc.creation.shape.abilityOrder, "unique");
  named(dcc.xp, "ascending");
  named(dcc.languages.valueSchema, "language");
  const definitions: unknown[] = [];
  const roots = compileShapes(
    { system: gameSystemSchema, theme: manifestSchema, listing: listingSchema, tableSet: storedSetSchema },
    { definitions, effects }
  );
  return { roots, definitions, retired: Object.fromEntries(retiredThemes) };
}
