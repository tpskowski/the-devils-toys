import { readFile } from "node:fs/promises";
import sharp from "sharp";
import {
  CIGARETTE_COLUMNS as COLUMNS,
  CIGARETTE_CORNERS as CORNERS,
  CIGARETTE_D10_NUMERALS as KITE_LABELS,
  CIGARETTE_NUMERALS as LABELS,
  CIGARETTE_ROWS as ROWS,
  CIGARETTE_TETRAHEDRON_FACES as TETRAHEDRON_FACES,
  CIGARETTE_TILE as TILE,
  DICE_DECALS
} from "../client/src/chinese-cigarettes-layout.ts";
import { fileURLToPath } from "node:url";

const source = new URL("../artifacts/dice-textures/roanapur-1995/paint.webp", import.meta.url);
const digits = JSON.parse(
  await readFile(new URL("../artifacts/dice-textures/chinese-cigarettes/numerals.json", import.meta.url), "utf8")
);
const primer = "#e5dbc0";

function labelArt(label, x, y, maxHeight, maxWidth, angle = 0) {
  let advance = 0;
  const glyphs = [...label].map((digit) => {
    const glyph = { ...digits[Number(digit)], x: advance };
    advance += glyph.advance + 42;
    return glyph;
  });
  const left = Math.min(...glyphs.map((glyph) => glyph.x + glyph.bounds[0]));
  const right = Math.max(...glyphs.map((glyph) => glyph.x + glyph.bounds[2]));
  const bottom = Math.min(...glyphs.map((glyph) => glyph.bounds[1]));
  const top = Math.max(...glyphs.map((glyph) => glyph.bounds[3]));
  const scale = Math.min(maxHeight / (top - bottom), maxWidth / (right - left));
  const width = (right - left) * scale;
  const height = (top - bottom) * scale;
  const paths = glyphs.map((glyph) => `<path transform="translate(${glyph.x})" d="${glyph.path}"/>`).join("");
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    <g transform="scale(${scale} ${-scale}) translate(${-(left + right) / 2} ${-(bottom + top) / 2})"
      fill="${primer}">${paths}</g>
    ${
      label === "6" || label === "9"
        ? `<path d="M${-width / 3} ${height / 2 + 3}h${width * (2 / 3)}" stroke="${primer}" stroke-width="1.6"/>`
        : ""
    }
  </g>`;
}

// Vary the corrosion across faces without adding a second image or atlas lookup.
const paint = await sharp(fileURLToPath(source)).resize(384, 384, { fit: "cover" }).png().toBuffer();
const samples = await Promise.all(
  [
    [0, 0],
    [100, 124],
    [184, 44],
    [57, 184]
  ].map(([left, top]) =>
    sharp(paint).extract({ left, top, width: 200, height: 200 }).resize(TILE, TILE).png().toBuffer()
  )
);
const markings =
  `<path d="M48 43h4m3 0h8m3 0h4m3 0h8M47 85h9m17 0h8" stroke="${primer}" stroke-width="1.25" opacity=".68"/>` +
  '<path d="M60 86h9" stroke="#da8053" stroke-width="2.6" opacity=".9"/>';
const graphics = [
  ...LABELS.map((label) => markings + labelArt(label, 64, 63, 31, 42)),
  ...TETRAHEDRON_FACES.map((vertices) =>
    vertices
      .map((vertex, index) => {
        const [x, y] = CORNERS[index];
        return labelArt(String(vertex + 1), x + (64 - x) * 0.42, y + (74 - y) * 0.42, 15, 13, [0, -120, 120][index]);
      })
      .join("")
  ),
  ...KITE_LABELS.map((label) => labelArt(label, 64, 64, 19, 25))
];
const tiles = await Promise.all(
  graphics.map((elements, index) =>
    sharp(samples[index % samples.length])
      .composite([
        {
          input: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}">${elements}</svg>`
          )
        }
      ])
      .png()
      .toBuffer()
  )
);
const decals = DICE_DECALS.map((label) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}">${labelArt(label, 64, 64, 59, 78)}</svg>`
  )
);
tiles.push(samples[0], ...decals);
await sharp({ create: { width: TILE * COLUMNS, height: TILE * ROWS, channels: 4, background: "#00000000" } })
  .composite(
    tiles.map((input, index) => ({
      input,
      left: (index % COLUMNS) * TILE,
      top: Math.floor(index / COLUMNS) * TILE
    }))
  )
  .webp({ quality: 82, effort: 6 })
  .toFile(fileURLToPath(new URL("../client/src/assets/roanapur-1995-v1.webp", import.meta.url)));
