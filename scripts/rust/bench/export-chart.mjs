// Render the active campaign results as one self-contained SVG for the report.
// Usage: node scripts/rust/bench/export-chart.mjs live.json large.json > exports.svg
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const parts = process.argv.slice(2).map((name) => JSON.parse(readFileSync(name, "utf8")));
assert.equal(parts.length, 2, "Provide a normal and a near-limit live comparison");
const sample = parts[0].environment;
for (const { environment, live } of parts) {
  assert(live && !environment.quick);
  assert(environment.binarySha256 && environment.binarySha256 === sample.binarySha256);
  assert(environment.reference && environment.reference === sample.reference);
}

const sizes = parts.flatMap((part) => part.results);
assert.deepEqual(
  sizes.map((s) => s.requestedMiB),
  [128, 512, 2016]
);
const series = sizes.map(({ requestedMiB, files, runs }) => {
  assert.equal(files, 64);
  assert(runs.every((r) => r.verified && r.live.tabs === 22 && r.live.users === 11));
  return ["node", "rust"].map((host) => {
    const data = runs.filter((r) => r.mode === host).map((r) => r.export);
    assert.equal(data.length, requestedMiB === 2016 ? 1 : 2);
    const seconds = data.reduce((n, r) => n + r.wallMs, 0) / data.length / 1000;
    const memory = Math.max(...data.map((r) => r.extraMiB));
    assert(Number.isFinite(seconds) && seconds > 0 && Number.isFinite(memory) && memory >= 0);
    return { host, seconds, memory };
  });
});

const number = (n, digits) =>
  n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const ink = "#152b37";
const muted = "#445c66";
const out = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 488" width="1060" height="488" role="img" aria-labelledby="title detail">',
  '<title id="title">Campaign export with 22 connected tabs</title>',
  '<desc id="detail">Mean seconds to receive the full archive and maximum increase in resident memory, for each server and campaign size. Both scales begin at zero. The report links to all measurements.</desc>',
  '<rect width="1060" height="488" rx="8" fill="#f8faf9"/>',
  '<g font-family="DejaVu Sans, sans-serif" style="font-variant-numeric:tabular-nums">'
];
function text(x, y, value, size = 17, color = ink, weight = 400, anchor = "start") {
  out.push(
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${value}</text>`
  );
}
text(30, 42, "Campaign export with 22 connected tabs", 26, ink, 700);
text(
  30,
  72,
  "64 images per campaign. One GM and ten players continued sending requests throughout the transfer.",
  16,
  muted
);
text(30, 121, "Target size", 18, ink, 700);
text(166, 121, "Host", 18, ink, 700);
text(250, 121, "Download time, seconds", 18, ink, 700);
text(642, 121, "Extra server memory, MiB", 18, ink, 700);
const maxTime = Math.max(...series.flat().map((r) => r.seconds));
const maxMemory = Math.max(...series.flat().map((r) => r.memory));
for (const [i, pair] of series.entries()) {
  const y = 140 + 95 * i;
  out.push(`<path d="M30 ${y} H1030" stroke="#cbd6d8"/>`);
  text(30, y + 52, number(sizes[i].requestedMiB, 0) + " MiB", 17, ink, 700);
  for (const [j, row] of pair.entries()) {
    const color = j ? "#00796c" : "#465885";
    const base = y + 36 + 33 * j;
    text(166, base, j ? "Rust" : "Node", 16, color, 700);
    for (const [x, end, ratio, value] of [
      [250, 593, row.seconds / maxTime, number(row.seconds, 2)],
      [642, 1030, row.memory / (maxMemory || 1), number(row.memory, 1)]
    ]) {
      for (const [width, fill] of [
        [270, "#e1e9e9"],
        [270 * ratio, color]
      ]) {
        out.push(`<rect x="${x}" y="${base - 13}" width="${width.toFixed(3)}" height="16" fill="${fill}"/>`);
      }
      text(end, base, value, 17, ink, 700, "end");
    }
  }
}
text(
  30,
  446,
  "Bars start at zero. Values show mean time to the last byte and peak RSS growth over the pre-export baseline.",
  15,
  muted
);
text(
  30,
  470,
  "Two runs per host at 128 and 512 MiB, one at 2,016 MiB. Each restore passed file and database checks.",
  15,
  muted
);
out.push("</g></svg>");
console.log(out.join("\n"));
