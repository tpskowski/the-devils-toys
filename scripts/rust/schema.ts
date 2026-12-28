import { themeGrammar } from "./themes.js";
import * as eggs from "../../server/src/easter-egg-messages.js";
import * as schema from "../../server/src/schema-sql.js";
import { retiredThemes, retiredDiceThemes } from "../../server/src/retired-themes.js";
import { builtinSystems } from "../../server/src/builtin-systems.js";
import {
  REPOSITORY_TABLE_IMPORT_SCRIPT,
  REPOSITORY_TABLE_README
} from "../../server/src/repository-table-import-script.js";
import {
  THEME_API,
  spellSettings,
  DICE_SHAPES,
  DEFAULT_DICE_PREFERENCES,
  DICE_THEMES,
  diceGeometry,
  diceResultFaces,
  SAMPLE_CSV,
  themeColors,
  BUILTIN_TABLE_TAGS,
  defaultTagLabel
} from "@devils-toys/shared";

// Only immutable schema inputs are exported. Keep the DB-opening module out
// of the build, even if a developer sets DEVILS_TOYS_DATA_DIR.
export const resources = {
  RETIRED_THEMES: Object.fromEntries(retiredThemes),
  BUILTIN_SYSTEM_IDS: Object.keys(builtinSystems),
  ROOM_MESSAGES: [
    [eggs.CALENDAR_STRICT_TIME_EGG_ID, eggs.CALENDAR_STRICT_TIME_EGG_MESSAGE],
    [eggs.MAP_NOTATION_ROAD_EGG_ID, eggs.MAP_NOTATION_ROAD_EGG_MESSAGE]
  ],
  LEGACY_SPELLS: spellSettings(),
  DICE_THEMES,
  DEFAULT_DICE_PREFERENCES,
  RETIRED_DICE_THEMES: [...retiredDiceThemes],
  DICE_MESHES: Object.fromEntries(
    DICE_SHAPES.map((shape) => {
      const geometry = diceGeometry(shape);
      return [shape, { ...geometry, resultFaces: diceResultFaces(shape, geometry) }];
    })
  ),
  THEME_GRAMMAR: themeGrammar(),
  THEME_COLORS: themeColors,
  THEME_API,
  REPOSITORY_TABLE_IMPORT_SCRIPT,
  REPOSITORY_TABLE_README,
  SAMPLE_CSV
};
export const data = {
  ...schema,
  themes: [...retiredThemes],
  dice: [...retiredDiceThemes],
  systems: Object.entries(builtinSystems).map(([id, system]) => [id, system.name]),
  tags: BUILTIN_TABLE_TAGS.map((id) => [id, defaultTagLabel(id)])
};
