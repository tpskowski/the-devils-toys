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

// Use the same reference checks and namespace rewriting as the editor.
import { refuseUninstallableBundle, refuseUninstallableCreation } from "../../../server/src/system-install.js";
import { parseSetJson } from "../../../server/src/table-json.js";
import { renameSystem } from "../../../server/src/system-bundles.js";
import { resolveSystemConfiguration, classifyItem } from "@devils-toys/shared";
globalThis.checkReferences = (content) => {
  refuseUninstallableBundle(content);
  refuseUninstallableCreation(content);
  for (const source of content.system.sourceDocuments) {
    if (!source.tablesFile) continue;
    const table = content.tables[source.tablesFile];
    if (table === undefined) throw Error("The bundle is missing a declared table file.");
    parseSetJson(table, source.tablesFile);
  }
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

// Source offsets must agree with the rich-text client, even after escaping.
import { wikiMentionSpans, plainWikiDirectives } from "@devils-toys/shared";
import { campaignHeading, campaignWikiDirectives } from "../../../server/src/campaign-wiki-mentions.js";
globalThis.campaignHeading = (markdown) => JSON.stringify(campaignHeading(markdown));
globalThis.campaignSpans = ({ markdown, attribute }) => JSON.stringify(campaignWikiDirectives(markdown, attribute));
globalThis.wikiSpans = (markdown) => JSON.stringify(wikiMentionSpans(markdown));
globalThis.wikiSearchText = (markdown) => JSON.stringify(plainWikiDirectives(markdown));

import { weaponsInHand, itemRange, classifyItem as classifyWeapon, splitItemLabel } from "@devils-toys/shared";
globalThis.encounterHeld = ({ list, sheet }) => JSON.stringify(weaponsInHand(sheet, list));
globalThis.encounterAttack = ({ attacks, bare, weaponRange }) => {
  const { name, spec, trailing } = splitItemLabel(attacks);
  return JSON.stringify(
    spec
      ? classifyWeapon({ name, spec, detail: trailing, weaponRange })
      : { range: itemRange({ name: bare }, weaponRange) }
  );
};
