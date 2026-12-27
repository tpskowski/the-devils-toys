// Optional artwork preparation. Normal builds use the checked-in WebPs.
// node scripts/build-crew-portraits.mjs ../devils-toys-boy-problems/portraits
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const source = process.argv[2];
if (!source) throw new Error("Pass the directory containing the 22 numbered portrait WebPs.");
const assets = fileURLToPath(new URL("../client/src/assets/", import.meta.url));
const destination = join(assets, "crew-portraits");
const files = (await readdir(source)).filter((name) => /^\d\d-.*\.webp$/.test(name)).sort();
if (files.length !== 22) throw new Error("Expected the complete set of 22 portraits.");
await mkdir(destination, { recursive: true });

// Keep the gradient and line art with the image when it appears on a token,
// in the portrait viewer or in an exported campaign.
const washes = [
  ["#ffffbf", "#67ead6"],
  ["#ffeb98", "#ff609b"],
  ["#ffe9a6", "#fa9769"],
  ["#ffb4dd", "#a685fd"],
  ["#ffd8ce", "#f34b9c"],
  ["#f2fda0", "#29c7bd"],
  ["#86ffea", "#8890ff"],
  ["#ffb3d1", "#ffac59"]
];
const repeat = (count, draw) => Array.from({ length: count }, (_, index) => draw(index)).join("\n");
const patterns = {
  orbit: `<ellipse cx="300" cy="177" rx="207" ry="56" transform="rotate(-9 300 177)" opacity=".76"/>
    <ellipse cx="224" cy="200" rx="224" ry="59" transform="rotate(-32 224 200)"/>`,
  triangles: `<path d="M30 350 200 28 475 298Z"/>
    <path opacity=".79" d="M43 126 470 54 311 437Z"/>
    <path d="M392 156 476 143 446 221Z"/>`,
  burst: repeat(
    30,
    (i) =>
      `<path transform="rotate(${i * 12 + 5} 254 228)" d="M254 110v-${[163, 73, 118][i % 3]}" opacity="${i % 3 === 1 ? 0.76 : 1}"/>`
  ),
  waves: repeat(
    4,
    (i) =>
      `<path transform="translate(0 ${i * 22})" d="M-10 132 C80 -12 146 123 222 206 S390 348 528 66" opacity="${1 - i * 0.11}"/>`
  ),
  diamonds: `<path d="M18 240 276 24 494 164 240 412Z"/>
    <path opacity=".76" d="M54 194 219 38 465 262 265 406Z"/>
    <path d="M67 48Q72 92 104 96Q72 100 67 144Q62 100 30 96Q62 92 67 48Z M443 279Q448 317 474 321Q448 325 443 363Q438 325 412 321Q438 317 443 279Z"/>`,
  lightning: `<path d="M-12 274 120 72 97 207 314 58 257 190 482 30 383 237 538 134"/>
    <path opacity=".74" d="M-14 327 83 182 62 293 265 146 208 277 432 118 333 324 536 186"/>`,
  arches: repeat(
    3,
    (i) =>
      `<rect x="${41 + i * 24}" y="${37 + i * 24}" width="${414 - i * 48}" height="550" rx="${207 - i * 24}" transform="rotate(21 248 247)" opacity="${1 - i * 0.14}"/>`
  )
};

// The eight role cards use the same 4 x 2 layout as the transparent character prints.
const rolePatterns = ["orbit", "triangles", "burst", "waves", "lightning", "arches", "diamonds", "orbit"];
const galleryPatterns = [
  "lightning",
  "waves",
  "diamonds",
  "burst",
  "arches",
  "orbit",
  "triangles",
  "waves",
  "burst",
  "arches",
  "triangles",
  "lightning",
  "diamonds",
  "waves",
  "orbit",
  "burst",
  "triangles",
  "lightning",
  "arches",
  "diamonds",
  "orbit",
  "waves"
];
function lineArt(pattern, mirror) {
  return `<g fill="none" stroke="white" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"
    transform="${mirror ? "translate(512 0) scale(-1 1)" : "translate(0 0)"}">${patterns[pattern]}</g>`;
}
const roleArt = rolePatterns.map((pattern, index) => lineArt(pattern, index === 7));
await writeFile(
  join(assets, "paper-crew-patterns.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 1024" preserveAspectRatio="none">
${roleArt
  .map(
    (art, index) =>
      `<svg x="${(index % 4) * 512}" y="${Math.floor(index / 4) * 512}" width="512" height="512" overflow="hidden">${art}</svg>`
  )
  .join("\n")}
</svg>\n`
);

async function render(name, art, color, pattern) {
  const [light, dark] = washes[color];
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
    <radialGradient id="g" cx=".15" cy=".15" r=".97"><stop stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></radialGradient>
    <rect width="512" height="512" fill="url(#g)"/>
    ${pattern}
  </svg>`;
  await sharp(Buffer.from(svg))
    .composite([{ input: await art.png().toBuffer(), gravity: "south" }])
    .webp({ quality: 88, effort: 5 })
    .toFile(join(destination, name));
}

// Four columns and two rows. Trim the small gap between the original prints.
const roles = ["fixer", "driver", "muscle", "inside-man", "hacker", "leader", "grifter", "new-kid"];
for (const [index, role] of roles.entries()) {
  const art = sharp(join(assets, "paper-crew.webp"))
    .extract({ left: Math.round((index % 4) * 443.5), top: index < 4 ? 0 : 445, width: 443, height: 431 })
    .resize(504, 496, { fit: "inside" });
  await render("role-" + role + ".webp", art, index, roleArt[index]);
}
for (const [index, name] of files.entries()) {
  await render(
    name,
    sharp(join(source, name)).resize(512, 512),
    index % 8,
    lineArt(galleryPatterns[index], index % 2 === 0)
  );
}
