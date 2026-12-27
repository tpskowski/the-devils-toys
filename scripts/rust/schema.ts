import * as schema from "../../server/src/schema-sql.js";
import { retiredThemes, retiredDiceThemes } from "../../server/src/retired-themes.js";
import { builtinSystems } from "../../server/src/builtin-systems.js";
import { BUILTIN_TABLE_TAGS, defaultTagLabel } from "@devils-toys/shared";

// Only immutable schema inputs are exported. Keep the DB-opening module out
// of the build, even if a developer sets DEVILS_TOYS_DATA_DIR.
export const data = {
  ...schema,
  themes: [...retiredThemes],
  dice: [...retiredDiceThemes],
  systems: Object.entries(builtinSystems).map(([id, system]) => [id, system.name]),
  tags: BUILTIN_TABLE_TAGS.map((id) => [id, defaultTagLabel(id)])
};
