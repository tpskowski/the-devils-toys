export function refuseUnsafePaths(names) {
  native("validateNames", names);
}
export function readZipDirectory(file) {
  return { entries: native("directory", file) };
}
export function extractZipEntries(file, entries, destination, { maxBytes }) {
  return native("extract", [file, destination, maxBytes, entries.length]);
}
