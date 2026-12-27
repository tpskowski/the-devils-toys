import { createHash } from "node:crypto";
import fs from "node:fs";

/** Use the same on-disk digest as before without retaining an entire map. */
export function digestOfFile(file: string) {
  const digest = createHash("sha256");
  const buf = Buffer.alloc(256 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    for (;;) {
      const bytes = fs.readSync(fd, buf, 0, buf.length, null);
      if (!bytes) return digest.digest("hex");
      digest.update(buf.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(fd);
  }
}
