// Shared declarative validation for systems and for stale theme revisions.
// This compartment has no host bindings for SQL, paths, networking or events.
import { gameSystemSchema } from "../../../server/src/system-schema.js";
import { compileThemeDesign, themeCompilerRevision } from "../../../server/src/theme-bundle.js";

globalThis.Buffer = { byteLength: utf8Length };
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
globalThis.compilerRevision = () => JSON.stringify(themeCompilerRevision);

// Keep validation of declarative mechanics and namespace rewrites in lockstep
// with the editor while the catalog reader and storage are ported.
import {
  refuseUninstallableBundle,
  refuseUninstallableCreation,
  verifySystemTables
} from "../../../server/src/system-install.js";
import { renameSystem } from "../../../server/src/system-bundles.js";
import { resolveSystemConfiguration, classifyItem } from "@devils-toys/shared";
globalThis.checkReferences = (content) => {
  refuseUninstallableBundle(content);
  refuseUninstallableCreation(content);
  verifySystemTables(content.system.id, content.system, content.tables);
  return "true";
};
globalThis.renameSystem = ({ content, id, name }) => JSON.stringify(renameSystem(content, id, name ?? undefined));
globalThis.contentModules = (composition) => JSON.stringify(resolveSystemConfiguration(composition).contentModuleIds);
globalThis.classify = (inputs) => JSON.stringify(inputs.map(classifyItem));

import { listingSchema, manifestSchema } from "../../../server/src/theme-manifest.js";
import { themeSample } from "@devils-toys/shared";
globalThis.checkManifest = (value) => JSON.stringify(manifestSchema.parse(value));
globalThis.checkListing = (value) => JSON.stringify(listingSchema.parse(value));
globalThis.renderPreview = ({ theme, variant }) =>
  JSON.stringify(themeSample(theme, { variant: variant ?? undefined }));
