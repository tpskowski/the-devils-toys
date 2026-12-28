import stoneAtlasUrl from "./assets/dungeon-stone-v1.webp";
import firstEditionAtlasUrl from "./assets/first-edition-v1.webp";
import ciruelaAtlasUrl from "./assets/ciruela-v1.webp";
import playAtlasUrl from "./assets/play-v1.webp";
import wrappingPaperAtlasUrl from "./assets/christmas-wrap-v1.webp";
import cigaretteAtlasUrl from "./assets/chinese-cigarettes-v1.webp";
import roanapurAtlasUrl from "./assets/roanapur-1995-v1.webp";
import productionAtlasUrl from "./assets/production-blocks-v1.webp";
import shinjiAtlasUrl from "./assets/shinji-swirl-v1.webp";
import {
  CIGARETTE_COLUMNS,
  CIGARETTE_NUMERALS,
  CIGARETTE_ROWS,
  DICE_DECAL_OFFSET,
  DICE_DECALS
} from "./chinese-cigarettes-layout";
import { themeSafeMode, type BuiltInDie, type DiceAppearance } from "@devils-toys/shared";

export const firstEditionColors: Record<BuiltInDie, string> = {
  d3: "#df8fa2",
  d4: "#f5d349",
  d5: "#9dbf59",
  d6: "#dc652e",
  d7: "#b294cc",
  d8: "#4ab675",
  d10: "#da5149",
  d00: "#57bdbb",
  d12: "#608eac",
  d14: "#edab48",
  d16: "#8d9bd2",
  d20: "#f1ead5",
  d24: "#c57d5e",
  d30: "#96cae0"
};

export const diceAtlasUrls: Record<NonNullable<DiceAppearance["texture"]>, string> = {
  "first-edition-v1": firstEditionAtlasUrl,
  "ciruela-v1": ciruelaAtlasUrl,
  "play-v1": playAtlasUrl,
  "christmas-wrap-v1": wrappingPaperAtlasUrl,
  "dungeon-stone-v1": stoneAtlasUrl,
  "chinese-cigarettes-v1": cigaretteAtlasUrl,
  "roanapur-1995-v1": roanapurAtlasUrl,
  "shinji-swirl-v1": shinjiAtlasUrl,
  "production-blocks-v1": productionAtlasUrl
};

export const DICE_SWATCH_TILE = DICE_DECAL_OFFSET + DICE_DECALS.length;
// These finishes support live custom lettering and a rim on faceted geometry.
export function usesFoil(texture: DiceAppearance["texture"]) {
  return texture === "play-v1" || texture === "ciruela-v1";
}

export function usesProjectedTexture(texture: DiceAppearance["texture"]) {
  return (
    usesFoil(texture) ||
    texture === "christmas-wrap-v1" ||
    texture === "first-edition-v1" ||
    texture === "dungeon-stone-v1" ||
    texture === "shinji-swirl-v1" ||
    texture === "production-blocks-v1"
  );
}

export function packagedTexture(value: DiceAppearance["texture"]) {
  return !themeSafeMode() && value && /^\/api\/theme-assets\/[a-f0-9]{64}$/.test(value) ? value : undefined;
}

function tilePosition(tile: number) {
  const x = tile % CIGARETTE_COLUMNS;
  const y = Math.floor(tile / CIGARETTE_COLUMNS);
  return `${(x * 100) / (CIGARETTE_COLUMNS - 1)}% ${(y * 100) / (CIGARETTE_ROWS - 1)}%`;
}

// Projected sets store the ink separately. Layer its decal over the pigment
// tile for a flat chat thumbnail, leaving the picker's baked d20 intact.
export function diceTexturePreviewStyle(texture: DiceAppearance["texture"], face?: number) {
  if (packagedTexture(texture))
    return { backgroundImage: 'url("' + texture + '")', backgroundSize: "cover", color: "inherit" };
  const url = texture && diceAtlasUrls[texture];
  if (!url) return;
  const tiles = usesProjectedTexture(texture)
    ? face === undefined
      ? [DICE_SWATCH_TILE + 1]
      : [DICE_DECAL_OFFSET + face - 1, DICE_SWATCH_TILE]
    : [CIGARETTE_NUMERALS.indexOf(String(face ?? 20))];
  return {
    backgroundImage: tiles.map(() => `url("${url}")`).join(", "),
    backgroundSize: `${CIGARETTE_COLUMNS * 100}% ${CIGARETTE_ROWS * 100}%`,
    backgroundPosition: tiles.map(tilePosition).join(", ")
  };
}
