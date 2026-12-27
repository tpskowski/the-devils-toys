import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import yazl from "yazl";
import yauzl from "yauzl";
import { checkKeyLocation, checkSpace, directory, fileSize, keyFile, maxBytes, sha } from "./files.js";
import { allowedPath, validateManifest, type Manifest, type Inventory, type BackupFile } from "./manifest.js";

const magic = Buffer.from("TDTBAK1\n");
const manifestLimit = 32 * 1024 * 1024;

function recoveryKey() {
  if (!keyFile) throw Error("This archive needs DEVILS_TOYS_BACKUP_KEY_FILE.");
  const key = fs.readFileSync(keyFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(key)) throw Error("Expected a 32-byte backup key encoded in hexadecimal.");
  return Buffer.from(key, "hex");
}

export function generateKey(file: string) {
  checkKeyLocation(file);
  fs.writeFileSync(file, randomBytes(32).toString("hex") + "\n", { flag: "wx", mode: 0o600, flush: true });
}

export async function writeArchive(file: string, root: string, m: Manifest) {
  const manifest = Buffer.from(JSON.stringify(m, null, 2) + "\n");
  if (manifest.length > manifestLimit) throw Error("Backup manifest exceeds the format limit.");
  const digest = sha(manifest);
  const zip = new yazl.ZipFile();
  const stream = zip.outputStream as Readable;
  zip.on("error", (err) => stream.destroy(err));
  const iv = randomBytes(12);
  const cipher = keyFile ? createCipheriv("aes-256-gcm", recoveryKey(), iv) : undefined;
  const out = fs.createWriteStream(file, { flags: "wx", mode: 0o600, flush: true });
  if (cipher) {
    cipher.setAAD(magic);
    out.write(Buffer.concat([magic, iv]));
  }
  const complete = cipher ? pipeline(stream, cipher, out) : pipeline(stream, out);
  try {
    zip.addBuffer(manifest, "manifest.json");
    zip.addBuffer(Buffer.from(digest), "manifest.sha256");
    for (const f of m.files) {
      if (f.from !== "archive") continue;
      const source = path.join(root, f.path);
      // Open one descriptor at a time, including for large libraries.
      zip.addReadStreamLazy(
        f.path,
        {
          compress: !f.path.startsWith("uploads/") || /\.md$/i.test(f.path),
          size: f.size,
          mode: 0o100600
        },
        (cb) => {
          const input = fs.createReadStream(source);
          input.on("error", (err) => stream.destroy(err));
          cb(null, input);
        }
      );
    }
    zip.end();
    await complete;
    if (cipher) fs.appendFileSync(file, cipher.getAuthTag(), { flush: true });
  } catch (error) {
    stream.destroy();
    await complete.catch(() => {});
    throw error;
  }
  return digest;
}

async function decrypt(file: string, scratch: string, requireEncryption: boolean) {
  const size = fileSize(file);
  if (size > maxBytes + manifestLimit + 256 * 1024 * 1024 || !Number.isSafeInteger(maxBytes) || maxBytes <= 0)
    throw Error("Archive exceeds the configured limit.");
  const header = Buffer.alloc(magic.length + 12);
  const tag = Buffer.alloc(16);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, header, 0, header.length, 0);
    if (!header.subarray(0, magic.length).equals(magic)) {
      if (requireEncryption) throw Error("This import requires an authenticated encrypted archive.");
      return file;
    }
    if (size <= header.length + tag.length) throw Error("Truncated encrypted archive.");
    fs.readSync(fd, tag, 0, tag.length, size - tag.length);
  } finally {
    fs.closeSync(fd);
  }
  const decipher = createDecipheriv("aes-256-gcm", recoveryKey(), header.subarray(magic.length));
  decipher.setAAD(magic);
  decipher.setAuthTag(tag);
  checkSpace(scratch, size);
  const plain = path.join(scratch, randomUUID() + ".zip");
  // Never parse unauthenticated bytes. Only this private temporary file
  // receives output before the tag has been checked.
  try {
    await pipeline(
      fs.createReadStream(file, { start: header.length, end: size - tag.length - 1 }),
      decipher,
      fs.createWriteStream(plain, { mode: 0o600, flags: "wx" })
    );
  } catch (error) {
    fs.rmSync(plain, { force: true });
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw error;
    throw Error("Backup authentication failed. Check the key and archive.");
  }
  return plain;
}

export interface Archive extends Inventory {
  encrypted: boolean;
  extract: (file: BackupFile, target: string) => Promise<void>;
  close: () => void;
}

export async function openArchive(file: string, scratch: string, requireEncryption = false): Promise<Archive> {
  const plain = await decrypt(file, scratch, requireEncryption);
  let handle: yauzl.ZipFile | undefined;
  const close = () => {
    handle?.close();
    if (plain !== file) fs.rmSync(plain, { force: true, maxRetries: 5, retryDelay: 50, recursive: true });
  };
  try {
    const zip = (handle = await yauzl.openPromise(plain, {
      autoClose: false,
      strictFileNames: true,
      validateEntrySizes: true
    }));
    const entries = new Map<string, yauzl.Entry>();
    if (zip.entryCount > 200002) throw Error("Too many entries in backup.");
    let expanded = 0;
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
      if ((mode && mode !== 0o100000) || entry.isEncrypted() || entries.has(name) || !entry.canDecodeFileData())
        throw Error("Duplicate, linked or unsupported archive entry.");
      if (name !== "manifest.json" && name !== "manifest.sha256") allowedPath(name);
      expanded += entry.uncompressedSize;
      if (!Number.isSafeInteger(expanded) || expanded > maxBytes + manifestLimit + 64)
        throw Error("Expanded archive exceeds the configured limit.");
      entries.set(name, entry);
    }
    async function small(name: string, max: number) {
      const entry = entries.get(name);
      if (!entry || entry.uncompressedSize > max) throw Error("Missing or oversized " + name);
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        if ((size += chunk.length) > max) throw Error("Oversized manifest.");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    }
    const bytes = await small("manifest.json", manifestLimit);
    const digest = sha(bytes);
    if ((await small("manifest.sha256", 64)).toString() !== digest) throw Error("Manifest checksum failed.");
    const manifest = validateManifest(JSON.parse(bytes.toString()));
    let count = 2;
    for (const f of manifest.files) {
      if (f.from !== "archive") continue;
      if (entries.get(f.path)?.uncompressedSize !== f.size) throw Error("Missing or truncated " + f.path);
      count++;
    }
    if (entries.size !== count) throw Error("Unlisted archive contents.");
    return {
      manifest,
      digest,
      encrypted: plain !== file,
      close,
      async extract(f, target) {
        const input = await zip.openReadStreamPromise(entries.get(f.path)!);
        const hash = createHash("sha256");
        let written = 0;
        directory(path.dirname(target));
        await pipeline(
          input,
          new Transform({
            transform(chunk, _encoding, done) {
              written += chunk.length;
              if (written > f.size) return done(Error("Expanded file exceeds the declared size."));
              hash.update(chunk);
              done(null, chunk);
            }
          }),
          fs.createWriteStream(target, { mode: 0o600, flags: "wx" })
        );
        if (written !== f.size || hash.digest("hex") !== f.hash) throw Error("Checksum failed for " + f.path);
      }
    };
  } catch (error) {
    close();
    throw error;
  }
}
