import cigaretteAtlasUrl from "./assets/chinese-cigarettes-v1.webp";
import roanapurAtlasUrl from "./assets/roanapur-1995-v1.webp";
import { CIGARETTE_COLUMNS, CIGARETTE_NUMERALS, CIGARETTE_ROWS } from "./chinese-cigarettes-layout";
import type { DiceAppearance } from "@devils-toys/shared";

export const diceAtlasUrls: Record<NonNullable<DiceAppearance["texture"]>, string> = {
  "chinese-cigarettes-v1": cigaretteAtlasUrl,
  "roanapur-1995-v1": roanapurAtlasUrl
};

const previewTile = CIGARETTE_NUMERALS.indexOf("20");
export function diceTexturePreviewStyle(texture: DiceAppearance["texture"]) {
  const url = texture && diceAtlasUrls[texture];
  if (url)
    return {
      backgroundImage: `url("${url}")`,
      backgroundSize: `${CIGARETTE_COLUMNS * 100}% ${CIGARETTE_ROWS * 100}%`,
      backgroundPosition: `${((previewTile % CIGARETTE_COLUMNS) * 100) / (CIGARETTE_COLUMNS - 1)}% ${(Math.floor(previewTile / CIGARETTE_COLUMNS) * 100) / (CIGARETTE_ROWS - 1)}%`
    };
}
