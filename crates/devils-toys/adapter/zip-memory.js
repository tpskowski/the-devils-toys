import { refuseUnsafePaths } from "./zip-safety.js";
export function unzipBounded(data, maxBytes, maxEntries, validate = refuseUnsafePaths) {
  let files;
  try {
    files = native("unzip", [maxBytes, maxEntries], data);
  } catch (error) {
    if (/too small|end-of-central-directory|invalid zip|truncated zip/i.test(error.message))
      throw new Error("That file is not a readable zip archive.");
    throw error;
  }
  validate(Object.keys(files));
  for (const name of Object.keys(files)) files[name] = Buffer.from(files[name], "base64");
  return files;
}
