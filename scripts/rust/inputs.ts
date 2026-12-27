// Compile the declarative request contracts to data for the Rust server.
// Keep this list explicit. A new Zod construct fails the build until its
// behavior, error and parity cases are covered by the native reader.
import { z } from "zod";
import * as character from "../../server/src/input/characters.js";
import { roomItemInput } from "../../server/src/input/inventory.js";
import * as group from "../../server/src/input/group.js";
import { planBInput, savedCampaign } from "../../server/src/input/core-plan-b.js";
import { coreSupportingInput, supportingSchema } from "../../server/src/input/core-supporting.js";
import { milestoneSchema, advancementSchema } from "../../server/src/input/core-advancement.js";
import { stateSchema, coreFeatInput } from "../../server/src/input/core-hero-feats.js";
import { timeOutInput } from "../../server/src/input/core-time-out.js";
import { sceneSchema, coreChaseInput } from "../../server/src/input/core-chase.js";
import { attackRequest, checkRequest, levelRequest } from "../../server/src/input/dcc.js";
import { castInput, mercurialInput } from "../../server/src/dcc-cast-input.js";
import { rollSchema, coverInput, protectionInput, keepMatchingSchema } from "../../server/src/roll-schema.js";
import { sheetActions } from "../../server/src/sheet-input.js";
import * as encounter from "../../server/src/encounter-schema.js";

export const contracts = (deckSize: number) => ({
  roll: rollSchema,
  character: character.newCharacterInput,
  linked: character.linkedCharacterInput,
  manual: character.manualCharacterInput,
  edit: character.editCharacterInput,
  "creation.roll": character.creationRollSchema,
  "creation.creation": character.creationChangeSchema,
  "creation.finish": character.finishCreationSchema,
  ...Object.fromEntries(Object.entries(sheetActions).map(([name, schema]) => ["sheet." + name, schema])),
  item: roomItemInput,
  group: group.groupWriteInput,
  order: group.orderInput,
  obligations: group.obligationSchema,
  assets: group.assetWriteInput,
  sheet: group.sheetWriteSchema,
  combatantAdd: encounter.combatantAdd,
  combatantPatch: encounter.combatantPatch,
  encounterCreate: encounter.encounterCreate,
  encounterEdit: encounter.encounterEdit,
  cards: encounter.initiativeCards(deckSize),
  check: checkRequest,
  attack: attackRequest,
  level: levelRequest,
  cast: castInput,
  mercurial: mercurialInput,
  cover: coverInput,
  protection: protectionInput,
  keep: keepMatchingSchema,
  timeout: timeOutInput,
  chase: coreChaseInput,
  chases: z.array(sceneSchema.nullable().catch(null)),
  feats: coreFeatInput,
  featState: stateSchema,
  advancement: advancementSchema,
  milestone: milestoneSchema,
  plan: planBInput,
  ledger: z.array(savedCampaign),
  supporting: coreSupportingInput,
  roster: z.array(supportingSchema).max(200)
});

function check(test: unknown, message = "Unknown input schema option"): asserts test {
  if (!test) throw new Error(message);
}
// Keep size-dependent fields symbolic until a system has been selected.
const deck = Number.MAX_SAFE_INTEGER;
export function compileContracts() {
  function visit(schema: z.ZodTypeAny): unknown {
    const d = schema._def;
    check(!d.coerce);
    const type = d.typeName.replace(/^Zod/, "");
    switch (type) {
      case "Unknown":
      case "Boolean":
        return { type };
      case "Default":
        return { type, inner: visit(d.innerType), value: d.defaultValue() };
      case "Optional":
      case "Nullable":
        return { type, inner: visit(d.innerType) };
      case "Catch":
        check(d.catchValue({}) === null);
        return { type, inner: visit(d.innerType) };
      case "Literal":
        return { type, value: d.value };
      case "Enum":
        return { type, values: d.values };
      case "Union":
        return { type, options: d.options.map(visit) };
      case "DiscriminatedUnion":
        return { type, key: d.discriminator, options: Array.from(d.optionsMap, ([k, v]: any) => [k, visit(v)]) };
      case "Record":
        return { type, key: visit(d.keyType), value: visit(d.valueType) };
      case "Effects":
        check(
          d.effect.type === "refinement" && d.description?.startsWith("native:"),
          "Name each refinement implemented in Rust"
        );
        return { type, name: d.description.slice(7), inner: visit(d.schema) };
      case "Array":
        check(!d.minLength?.message && !d.maxLength?.message && !d.exactLength?.message);
        return {
          type,
          inner: visit(d.type),
          min: d.minLength?.value,
          max: d.maxLength?.value === deck ? undefined : d.maxLength?.value,
          deck: d.maxLength?.value === deck,
          exact: d.exactLength?.value
        };
      case "Object":
        check(["strict", "strip"].includes(d.unknownKeys) && d.catchall._def.typeName === "ZodNever");
        return {
          type,
          strict: d.unknownKeys === "strict",
          fields: Object.entries(d.shape()).map(([k, v]) => [k, visit(v as z.ZodTypeAny)])
        };
      case "String":
      case "Number":
        return {
          type,
          checks: d.checks.map((c: Record<string, any>) => {
            check(!c.message);
            switch (c.kind) {
              case "min":
              case "max":
              case "length":
              case "int":
              case "trim":
              case "finite":
              case "uuid":
                return c;
              case "regex":
                check(["", "i"].includes(c.regex.flags));
                return {
                  kind: "regex",
                  pattern: (c.regex.ignoreCase ? "(?i)" : "") + c.regex.source.replaceAll("\\d", "[0-9]")
                };
              default:
                throw Error("Unmapped validation check " + c.kind);
            }
          })
        };
      default:
        throw Error("Unmapped validation schema " + type);
    }
  }
  return Object.fromEntries(Object.entries(contracts(deck)).map(([k, v]) => [k, visit(v)]));
}
