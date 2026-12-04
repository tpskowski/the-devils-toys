import sharp from "sharp";
import { readFile } from "node:fs/promises";
import {
  CIGARETTE_COLUMNS,
  CIGARETTE_CORNERS,
  CIGARETTE_D10_NUMERALS,
  CIGARETTE_NUMERALS,
  CIGARETTE_ROWS,
  CIGARETTE_TETRAHEDRON_FACES,
  CIGARETTE_TILE,
  DICE_DECALS
} from "../client/src/chinese-cigarettes-layout.ts";
import { fileURLToPath } from "node:url";

// Outlines from the project's bundled Bricolage Grotesque display type.
const digits = JSON.parse(
  await readFile(new URL("../artifacts/dice-textures/chinese-cigarettes/numerals.json", import.meta.url), "utf8")
);
const svg = (elements) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CIGARETTE_TILE}" height="${CIGARETTE_TILE}">${elements}</svg>`
  );
function ink(label, x, y, height, width, outline, angle = 0) {
  let advance = 0;
  const glyphs = [...label].map((digit) => {
    const glyph = { ...digits[Number(digit)], x: advance };
    advance += glyph.advance + 60;
    return glyph;
  });
  const left = Math.min(...glyphs.map((glyph) => glyph.x + glyph.bounds[0]));
  const right = Math.max(...glyphs.map((glyph) => glyph.x + glyph.bounds[2]));
  const bottom = Math.min(...glyphs.map((glyph) => glyph.bounds[1]));
  const top = Math.max(...glyphs.map((glyph) => glyph.bounds[3]));
  const scale = Math.min(height / (top - bottom), width / (right - left));
  const disambiguate = label === "6" || label === "9";
  const paths = glyphs.map((glyph) => `<path transform="translate(${glyph.x})" d="${glyph.path}"/>`).join("");
  return `<g transform="translate(${x} ${y}) rotate(${angle})">
    <g transform="scale(${scale} ${-scale}) translate(${-(left + right) / 2} ${-(bottom + top) / 2})"
       fill="#c99541" stroke="#803326" stroke-width="${outline / scale}" stroke-linejoin="round">${paths}</g>
    ${disambiguate ? `<path d="M${-height * 0.14} ${height / 2 + 3}h${height * 0.28}" stroke="#803326" stroke-width="${outline}"/>` : ""}
  </g>`;
}
const imagePath = (name) =>
  fileURLToPath(new URL(`../artifacts/dice-textures/chinese-cigarettes/${name}.webp`, import.meta.url));
const face = await sharp(imagePath("face")).resize(CIGARETTE_TILE, CIGARETTE_TILE).png().toBuffer();
const body = await sharp(imagePath("body")).resize(CIGARETTE_TILE, CIGARETTE_TILE).png().toBuffer();
const centers = CIGARETTE_NUMERALS.map((label) =>
  sharp(face)
    .composite([{ input: svg(ink(label, 64, 63, 34, 43, 2.4)) }])
    .png()
    .toBuffer()
);
const tetrahedra = CIGARETTE_TETRAHEDRON_FACES.map((vertices) => {
  const graphics =
    '<path d="M64 17L19 101H109Z" fill="none" stroke="#a13b30" stroke-width="2.5"/>' +
    vertices
      .map((vertex, index) => {
        const [x, y] = CIGARETTE_CORNERS[index];
        const centerX = x + (64 - x) * 0.4;
        const centerY = y + (74 - y) * 0.4;
        return (
          `<circle cx="${centerX}" cy="${centerY}" r="13" fill="#ead5a4" stroke="#a13b30" stroke-width="1.5"/>` +
          ink(String(vertex + 1), centerX, centerY, 14, 14, 1.25, [0, -120, 120][index])
        );
      })
      .join("");
  return sharp(body)
    .composite([{ input: svg(graphics) }])
    .png()
    .toBuffer();
});
// Kites need a smaller print area than square or triangular faces.
const compact = CIGARETTE_D10_NUMERALS.map((label) =>
  sharp(body)
    .composite([
      {
        input: svg(
          '<circle cx="64" cy="64" r="20" fill="#ecdbac" stroke="#a13b30" stroke-width="2"/>' +
            '<circle cx="64" cy="64" r="17.5" fill="none" stroke="#c99541" stroke-width="1"/>' +
            ink(label, 64, 63, 15, 23, 1.5)
        )
      }
    ])
    .png()
    .toBuffer()
);
const decals = DICE_DECALS.map((label) =>
  svg(
    '<circle cx="64" cy="64" r="43" fill="#ecdbac" stroke="#a13b30" stroke-width="4"/>' +
      '<circle cx="64" cy="64" r="37" fill="none" stroke="#c99541" stroke-width="2"/>' +
      ink(label, 64, 63, 37, 55, 2.8)
  )
);
const tiles = await Promise.all([...centers, ...tetrahedra, ...compact, body, ...decals]);
const output = fileURLToPath(new URL("../client/src/assets/chinese-cigarettes-v1.webp", import.meta.url));
await sharp({
  create: {
    width: CIGARETTE_TILE * CIGARETTE_COLUMNS,
    height: CIGARETTE_TILE * CIGARETTE_ROWS,
    channels: 4,
    background: "#00000000"
  }
})
  .composite(
    tiles.map((input, index) => ({
      input,
      left: (index % CIGARETTE_COLUMNS) * CIGARETTE_TILE,
      top: Math.floor(index / CIGARETTE_COLUMNS) * CIGARETTE_TILE
    }))
  )
  .webp({ quality: 84, effort: 6 })
  .toFile(output);
