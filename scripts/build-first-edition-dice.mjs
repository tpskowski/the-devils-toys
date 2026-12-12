import sharp from "sharp";
import { fileURLToPath } from "node:url";
import {
  CIGARETTE_COLUMNS as columns,
  CIGARETTE_ROWS as rows,
  CIGARETTE_TILE as size,
  CIGARETTE_NUMERALS,
  CIGARETTE_TETRAHEDRON_FACES,
  CIGARETTE_CORNERS,
  CIGARETTE_D10_NUMERALS,
  DICE_DECALS
} from "../client/src/chinese-cigarettes-layout.ts";

// Single-stroke dies cut into the mould. Each impression gets its own wax fill.
const cuts = [
  "M0 -17 C-14 -17 -14 17 0 17 C14 17 14 -17 0 -17Z",
  "M-7 -10 L2 -17 L2 17",
  "M-10 -9 C-7 -23 15 -18 9 -4 Q7 1 -10 16 H11",
  "M-10 -12 Q0 -22 9 -13 Q14 -4 0 -1 C17 -1 11 25 -10 13",
  "M6 17 V-17 L-11 7 H11",
  "M9 -16 H-8 L-9 -1 C13 -11 17 17 0 17 Q-6 17 -10 13",
  "M8 -15 C-7 -23 -15 11 -5 16 C9 23 17 1 3 -2 Q-4 -4 -10 4",
  "M-10 -16 H11 L-4 17",
  "M0 -1 C-18 -6 -8 -21 4 -16 C16 -11 7 -3 0 -1 C-15 4 -11 17 0 17 C13 17 15 4 0 -1Z",
  "M-8 15 C7 23 15 -11 5 -16 C-9 -23 -17 -1 -3 2 Q4 4 10 -4"
];
let state = 1974;
const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32;
function number(label, x, y, scale, angle = 0) {
  const paths =
    [...label]
      .map((digit, i) => {
        const offset = (i - (label.length - 1) / 2) * 27;
        return `<path transform="translate(${offset} ${random() - 0.5}) rotate(${random() * 5 - 2.5})" d="${cuts[digit]}"/>`;
      })
      .join("") + (["6", "9"].includes(label) ? '<path d="M-5 23h10"/>' : "");
  const width = 4.5 + random() * 0.9;
  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <g stroke="#fff8de" stroke-opacity=".62" stroke-width="${width + 1.4}" transform="translate(0 1)">${paths}</g>
    <g stroke="#38251d" stroke-opacity=".7" stroke-width="${width + 1}">${paths}</g>
    <g stroke="#211b19" stroke-width="${width}">${paths}</g>
    <g stroke="#77402b" stroke-opacity=".6" stroke-width="1.2" stroke-dasharray="3 7 1 5">${paths}</g></g>`;
}
const blank = () => Buffer.alloc(size * size * 4);
async function wax(content) {
  const data = await sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">${content}</svg>`)
  )
    .ensureAlpha()
    .raw()
    .toBuffer();
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const x = (i / 4) % size,
      y = Math.floor(i / 4 / size);
    const skip = Math.sin(x * 0.56 + y * 0.43) + Math.sin(y * 0.84 - x * 0.18);
    data[i + 3] *= (skip > 1.65 ? 0.48 : 1) * (random() < 0.09 ? 0.35 : 0.88 + 0.12 * random());
  }
  return data;
}
const tiles = [
  ...CIGARETTE_NUMERALS.map((label) => number(label, 64, 64, 1.03)),
  ...CIGARETTE_TETRAHEDRON_FACES.map((vertices) =>
    vertices
      .map((vertex, i) => {
        const [x, y] = CIGARETTE_CORNERS[i];
        return number(String(vertex + 1), x + (64 - x) * 0.39, y + (74 - y) * 0.39, 0.49, [0, -120, 120][i]);
      })
      .join("")
  ),
  ...CIGARETTE_D10_NUMERALS.map((label) => number(label, 64, 61, 0.65)),
  "",
  ...DICE_DECALS.map((label) => number(label, 64, 64, label.length === 1 ? 1.98 : 1.73))
];
const layers = [];
for (const content of tiles) layers.push(content ? await wax(content) : blank());
// Near-white grain is tinted by the individual die's plastic colour in the shader.
const grain = blank();
for (let i = 0; i < grain.length; i += 4) {
  const tone = 244 + random() * 11 - (random() < 0.014 ? 22 : 0);
  grain[i] = grain[i + 1] = grain[i + 2] = tone;
  grain[i + 3] = 255;
}
const raw = { width: size, height: size, channels: 4 };
const preview = await wax(number("20", 64, 64, 1.39));
layers.push(
  grain,
  await sharp({ create: { ...raw, background: "#f1ead5" } })
    .composite([{ input: preview, raw }])
    .raw()
    .toBuffer()
);
await sharp({ create: { width: columns * size, height: rows * size, channels: 4, background: "#00000000" } })
  .composite(
    layers.map((input, i) => ({ input, raw, left: (i % columns) * size, top: Math.floor(i / columns) * size }))
  )
  .webp({ lossless: true })
  .toFile(fileURLToPath(new URL("../client/src/assets/first-edition-v1.webp", import.meta.url)));
