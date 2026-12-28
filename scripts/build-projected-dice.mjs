import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  CIGARETTE_COLUMNS as COLUMNS,
  CIGARETTE_CORNERS as CORNERS,
  CIGARETTE_D10_NUMERALS as KITE_NUMBERS,
  CIGARETTE_NUMERALS as FACE_NUMBERS,
  CIGARETTE_ROWS as ROWS,
  CIGARETTE_TETRAHEDRON_FACES as TETRAHEDRON_FACES,
  CIGARETTE_TILE as TILE,
  DICE_DECALS
} from "../client/src/chinese-cigarettes-layout.ts";

const digits = JSON.parse(
  await readFile(new URL("../artifacts/dice-textures/chinese-cigarettes/numerals.json", import.meta.url), "utf8")
);

const svg = (content) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}">${content}</svg>`);

function drawNumeral(ink, label, x, y, height, width, angle = 0, outline, alphabet = digits) {
  let advance = 0;
  const glyphs = [...label].map((character) => {
    const glyph = alphabet[Number(character)];
    const positioned = { ...glyph, x: advance };
    advance += glyph.advance + 52;
    return positioned;
  });
  const left = Math.min(...glyphs.map((glyph) => glyph.x + glyph.bounds[0]));
  const right = Math.max(...glyphs.map((glyph) => glyph.x + glyph.bounds[2]));
  const bottom = Math.min(...glyphs.map((glyph) => glyph.bounds[1]));
  const top = Math.max(...glyphs.map((glyph) => glyph.bounds[3]));
  const scale = Math.min(height / (top - bottom), width / (right - left));
  const mark =
    label === "6" || label === "9"
      ? `<path d="M-6 ${height / 2 + 4}h12" fill="none" stroke="${ink}" stroke-width="2"/>`
      : "";
  // A fine plum keyline keeps pale ink legible even over the lightest pigments.
  const keyline = outline ? `stroke="${outline}" stroke-width="${(height * 0.068) / scale}" paint-order="stroke"` : "";
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    <g transform="scale(${scale} ${-scale}) translate(${-(left + right) / 2} ${-(bottom + top) / 2})"
      fill="${ink}" ${keyline}
      stroke-linejoin="round">${glyphs.map((glyph) => `<path transform="translate(${glyph.x})" d="${glyph.path}"/>`).join("")}</g>
    ${mark}
  </g>`;
}

// A diffuse ink pool curls through an otherwise quiet violet pour.
const pigment = Buffer.alloc(TILE * TILE * 3);
for (let row = 0; row < TILE; row++) {
  for (let col = 0; col < TILE; col++) {
    const x = (col / TILE) * 2 - 1;
    const y = (row / TILE) * 2 - 1;
    const bend = 1.8 * Math.exp(-2.6 * ((x + 0.2) ** 2 + (y - 0.09) ** 2));
    const across = x * Math.cos(bend) - y * Math.sin(bend);
    const along = x * Math.sin(bend) + y * Math.cos(bend);
    const center = 0.18 + 0.21 * Math.sin(2.9 * along + 0.45);
    const width = 0.13 + 0.1 * Math.exp(-3 * (along + 0.14) ** 2);
    const density = Math.exp(-(((across - center) / width) ** 2) - 1.3 * (along + 0.1) ** 2);
    const ink = 0.82 * density;
    const core = density ** 4;
    const haze = 0.5 + 0.5 * Math.sin(2.3 * along - across + 0.45 * Math.sin(3.4 * across));
    const violet = [85 + 16 * haze, 44 + 9 * haze, 122 + 22 * haze];
    const smoke = [29, 19, 40];
    const black = [9, 6, 13];
    for (let k = 0; k < 3; k++) {
      const base = violet[k] * (1 - ink) + smoke[k] * ink;
      pigment[(row * TILE + col) * 3 + k] = base * (1 - core) + black[k] * core;
    }
  }
}
const swatch = await sharp(pigment, { raw: { width: TILE, height: TILE, channels: 3 } })
  .png()
  .toBuffer();
async function writeAtlas(
  filename,
  swatch,
  ink,
  { outline, corners = "", faceWidth = 52, alphabet, wrap, previewBase = swatch } = {}
) {
  const numeral = (label, x, y, height, width, angle) =>
    drawNumeral(ink, label, x, y, height, width, angle, outline, alphabet);
  const preview = await sharp(previewBase)
    .composite([{ input: svg(numeral("20", 64, 64, 48, 78)) }])
    .png()
    .toBuffer();
  const tiles = await Promise.all([
    ...FACE_NUMBERS.map((label) => svg(corners + numeral(label, 64, 64, 35, faceWidth))),
    ...TETRAHEDRON_FACES.map((vertices) =>
      svg(
        vertices
          .map((vertex, index) => {
            const [x, y] = CORNERS[index];
            return numeral(String(vertex + 1), x + (64 - x) * 0.39, y + (74 - y) * 0.39, 17, 18, [0, -120, 120][index]);
          })
          .join("")
      )
    ),
    ...KITE_NUMBERS.map((label) => svg(numeral(label, 64, 61, 23, 30))),
    svg(""),
    ...DICE_DECALS.map((label) => svg(numeral(label, 64, 64, 70, 86))),
    swatch,
    preview,
    // Ciruela spans the three unused tiles at the end of the final row.
    ...(wrap ? [wrap] : [])
  ]);
  await sharp({ create: { width: TILE * COLUMNS, height: TILE * ROWS, channels: 4, background: "#00000000" } })
    .composite(
      tiles.map((input, i) => ({
        input,
        left: (i % COLUMNS) * TILE,
        top: Math.floor(i / COLUMNS) * TILE
      }))
    )
    .webp({ lossless: true })
    .toFile(fileURLToPath(new URL(`../client/src/assets/${filename}`, import.meta.url)));
}

await writeAtlas("shinji-swirl-v1.webp", swatch, "#abf52f");

const blocks = await sharp(
  svg(`
  <rect width="128" height="128" fill="#af2428"/>
  <g fill="#e06a1c">
    <rect x="12" y="14" width="32" height="39"/>
    <rect x="70" y="43" width="47" height="18"/>
    <rect x="31" y="86" width="23" height="33"/>
  </g>
  <g fill="#18181c">
    <rect x="34" y="14" width="10" height="23"/>
    <rect x="70" y="61" width="19" height="26"/>
    <rect x="10" y="78" width="21" height="12"/>
  </g>`)
)
  .png()
  .toBuffer();
await writeAtlas("production-blocks-v1.webp", blocks, "#ffffff");

const stone = await sharp(
  fileURLToPath(new URL("../artifacts/dice-textures/dungeon-stone/limestone.webp", import.meta.url))
)
  .resize(TILE, TILE)
  .sharpen()
  .png()
  .toBuffer();
await writeAtlas("dungeon-stone-v1.webp", stone, "#f4e9d0");

const wrappingPaper = await readFile(new URL("../artifacts/dice-textures/christmas-wrap.png", import.meta.url));
await writeAtlas("christmas-wrap-v1.webp", wrappingPaper, "#fff1cd");

// Play. The renderer projects this pigment across the solid. Ink stays in face
// coordinates, including the three independent numbers on each d4 triangle.
const play = await sharp(
  svg(`
  <defs>
    <linearGradient id="base" x1="0" x2=".45" y1="0" y2="1">
      <stop stop-color="#7130bb"/><stop offset=".47" stop-color="#ba28ba"/><stop offset="1" stop-color="#ff007c"/>
    </linearGradient>
    <radialGradient id="mint" cx=".17" cy=".17" r=".51">
      <stop stop-color="#82efc0"/><stop offset=".45" stop-color="#75ceef" stop-opacity=".85"/>
      <stop offset="1" stop-color="#6c85ff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="sun" cx=".96" cy=".46" r=".69">
      <stop stop-color="#ffbe57"/><stop offset=".51" stop-color="#ff686a"/>
      <stop offset="1" stop-color="#ff2a85" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <path fill="url(#base)" d="M0 0h128v128H0z"/>
  <path fill="url(#mint)" d="M0 0h128v128H0z"/>
  <path fill="url(#sun)" d="M0 0h128v128H0z"/>`)
)
  .png()
  .toBuffer();

// The dot sits inside the cube's corner but outside the shared triangle UVs.
const corners = `<circle fill="#fff9f4" cx="34" cy="34" r="3"/>`;
await writeAtlas("play-v1.webp", play, "#fff9f4", { outline: "#430c46", corners, faceWidth: 44 });
const ciruela = new URL("../artifacts/dice-textures/ciruela/", import.meta.url);
const plum = (name, columns = 1) =>
  sharp(fileURLToPath(new URL(name, ciruela)))
    .resize(columns * TILE, TILE)
    .png()
    .toBuffer();
await writeAtlas("ciruela-v1.webp", await plum("tetrahedron.webp"), "#f9e5ff", {
  outline: "#380d2a",
  alphabet: JSON.parse(await readFile(new URL("numerals.json", ciruela), "utf8")),
  wrap: await plum("plum.webp", 3),
  previewBase: await plum("preview.webp")
});
