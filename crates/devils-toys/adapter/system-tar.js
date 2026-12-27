export function readRepositoryTar(bytes, maxBytes) {
  return Object.entries(native("repositoryTar", maxBytes, bytes)).map(([name, body]) => ({
    name,
    bytes: Buffer.from(body, "base64")
  }));
}
export function stripArchivePrefix(entries) {
  const root = entries[0]?.name.split("/")[0];
  if (!root || entries.some((item) => !item.name.startsWith(root + "/"))) return { prefix: "", entries };
  return { prefix: root, entries: entries.map(({ name, bytes }) => ({ name: name.slice(root.length + 1), bytes })) };
}
