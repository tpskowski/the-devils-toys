// Shared declarative validation for systems and for stale theme revisions.
// This compartment has no host bindings for SQL, paths, networking or events.
import { gameSystemSchema } from "../../../server/src/system-schema.js";
import { compileThemeDesign, themeCompilerRevision } from "../../../server/src/theme-bundle.js";
import { readInstalledTheme } from "@devils-toys/shared";

globalThis.URL = class {
  constructor(input) {
    Object.assign(this, JSON.parse(resolveUrl(String(input))));
  }
  toString() {
    return this.href;
  }
};
globalThis.checkDefinition = (value) => {
  const result = gameSystemSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid definition at " + result.error.issues[0].path.join("."));
  return JSON.stringify(result.data);
};
globalThis.recompileDesign = ({ source, hash, notices }) => JSON.stringify(compileThemeDesign(source, hash, notices));
globalThis.checkPalette = (value) => JSON.stringify(readInstalledTheme(value));
globalThis.compilerRevision = () => JSON.stringify(themeCompilerRevision);
