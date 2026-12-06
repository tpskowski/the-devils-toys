import stoneAtlasUrl from "./assets/dungeon-stone-v1.webp";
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
import type { DiceAppearance } from "@devils-toys/shared";

export const diceAtlasUrls: Record<NonNullable<DiceAppearance["texture"]>, string> = {
  "christmas-wrap-v1": wrappingPaperAtlasUrl,
  "dungeon-stone-v1": stoneAtlasUrl,
  "chinese-cigarettes-v1": cigaretteAtlasUrl,
  "roanapur-1995-v1": roanapurAtlasUrl,
  "shinji-swirl-v1": shinjiAtlasUrl,
  "production-blocks-v1": productionAtlasUrl
};

export const DICE_SWATCH_TILE = DICE_DECAL_OFFSET + DICE_DECALS.length;
export function usesProjectedTexture(texture: DiceAppearance["texture"]) {
  return (
    texture === "christmas-wrap-v1" ||
    texture === "dungeon-stone-v1" ||
    texture === "shinji-swirl-v1" ||
    texture === "production-blocks-v1"
  );
}

const standardPreviewTile = CIGARETTE_NUMERALS.indexOf("20");
export function diceTexturePreviewStyle(texture: DiceAppearance["texture"]) {
  const previewTile = usesProjectedTexture(texture) ? DICE_SWATCH_TILE + 1 : standardPreviewTile;
  const url = texture && diceAtlasUrls[texture];
  if (url)
    return {
      backgroundImage: `url("${url}")`,
      backgroundSize: `${CIGARETTE_COLUMNS * 100}% ${CIGARETTE_ROWS * 100}%`,
      backgroundPosition: `${((previewTile % CIGARETTE_COLUMNS) * 100) / (CIGARETTE_COLUMNS - 1)}% ${(Math.floor(previewTile / CIGARETTE_COLUMNS) * 100) / (CIGARETTE_ROWS - 1)}%`
    };
}
