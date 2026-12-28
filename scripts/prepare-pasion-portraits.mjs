// Locally supplied portraits stay out of the system archive and source control.
import { mkdir, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.resolve(root, process.argv[2] || "../devils-toys-pasion-de-las-pasiones/source");
const target = path.join(root, "client/src/assets/pasion-portraits");
const portraits = [];
for (const [folder, first, last] of [
  ["Retratos", 1, 25],
  ["Playbooks/AI-restored", 26, 30]
]) {
  const dir = path.join(source, folder);
  const files = await readdir(dir);
  for (let n = first; n <= last; n++) {
    const prefix = String(n).padStart(2, "0") + "-";
    const matches = files.filter((file) => file.startsWith(prefix) && file.endsWith(".png"));
    if (matches.length !== 1) throw new Error("Expected one portrait starting with " + prefix + " in " + dir);
    portraits.push({
      source: path.join(dir, matches[0]),
      target: path.join(target, matches[0].replace(/\.png$/, ".webp"))
    });
  }
}
await mkdir(target, { recursive: true });
for (const portrait of portraits) {
  await sharp(portrait.source)
    .resize(768, 768, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 91 })
    .toFile(portrait.target);
}
console.log("Prepared " + portraits.length + " local portraits in " + target);
