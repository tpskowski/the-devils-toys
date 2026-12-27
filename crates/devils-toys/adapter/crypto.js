export const randomUUID = () => native("uuid");
export const randomBytes = (n) => Buffer.from(native("bytes", n));
export const randomInt = (lo, hi) => (hi === undefined ? native("random", lo) : lo + native("random", hi - lo));
export function createHash(algorithm, key) {
  if (algorithm !== "sha256") throw new Error("Unsupported digest");
  const parts = [];
  return {
    update(value) {
      parts.push(Buffer.from(value));
      return this;
    },
    digest(encoding) {
      const value = Buffer.from(native("digest", key ?? null, Buffer.concat(parts)));
      return encoding ? value.toString(encoding) : value;
    }
  };
}
export function createHmac(algorithm, key) {
  return createHash(algorithm, Buffer.from(key).toString("base64"));
}
export default { randomInt, randomUUID, randomBytes, createHash, createHmac };
