// Shared parsers, CSS compilation, preview and JS-specific regular expressions.
// This compartment has no host bindings for SQL, paths, networking or events.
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
globalThis.recompileDesign = ({ source, hash, notices }) => JSON.stringify(compileThemeDesign(source, hash, notices));
globalThis.compilerRevision = () => JSON.stringify(themeCompilerRevision);

import { classifyItem } from "@devils-toys/shared";
globalThis.classify = (inputs) => JSON.stringify(inputs.map(classifyItem));

import { themeSample } from "@devils-toys/shared";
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
