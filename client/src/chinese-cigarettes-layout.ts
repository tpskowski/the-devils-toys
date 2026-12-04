export const CIGARETTE_COLUMNS = 8;
export const CIGARETTE_TILE = 128;
export const CIGARETTE_NUMERALS = Array.from({ length: 20 }, (_, index) => String(index + 1));
export const CIGARETTE_TETRAHEDRON_FACES = [
  [0, 1, 2],
  [0, 3, 1],
  [0, 2, 3],
  [1, 3, 2]
];
export const CIGARETTE_D10_NUMERALS = [
  ...Array.from({ length: 11 }, (_, value) => String(value)),
  "00",
  "20",
  "30",
  "40",
  "50",
  "60",
  "70",
  "80",
  "90"
];
export const CIGARETTE_D10_OFFSET = CIGARETTE_NUMERALS.length + CIGARETTE_TETRAHEDRON_FACES.length;
export const DICE_BODY_TILE = CIGARETTE_D10_OFFSET + CIGARETTE_D10_NUMERALS.length;
export const DICE_DECAL_OFFSET = DICE_BODY_TILE + 1;
export const DICE_DECALS = Array.from({ length: 30 }, (_, index) => String(index + 1));
export const CIGARETTE_ROWS = Math.ceil((DICE_DECAL_OFFSET + DICE_DECALS.length) / CIGARETTE_COLUMNS);
export const CIGARETTE_CORNERS = [
  [64, 10],
  [10, 107],
  [118, 107]
] as const;

export function cigaretteTileUv(index: number, x: number, y: number): [number, number] {
  return [
    ((index % CIGARETTE_COLUMNS) * CIGARETTE_TILE + x) / (CIGARETTE_COLUMNS * CIGARETTE_TILE),
    (Math.floor(index / CIGARETTE_COLUMNS) * CIGARETTE_TILE + y) / (CIGARETTE_ROWS * CIGARETTE_TILE)
  ];
}

/** Convert Three.js mesh UVs to a padded tile in the top-origin atlas. */
export function diceTileUv(index: number, u: number, v: number, padding: number): [number, number] {
  const size = CIGARETTE_TILE - padding * 2;
  return cigaretteTileUv(index, padding + u * size, padding + (1 - v) * size);
}
