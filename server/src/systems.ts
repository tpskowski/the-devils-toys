import fs from "node:fs";
import { z } from "zod";
import {
  evaluateCharacterWarnings,
  resolveSystemConfiguration,
  type GameSystem,
  type SystemId,
  type SystemConfiguration
} from "@devils-toys/shared";
import { builtinSystems, isBuiltinSystem } from "./builtin-systems.js";
import { systemRulesFile } from "./system-content.js";
import { tablesForSetJson } from "./table-json.js";
import { substituteTableLinks } from "./rules-substitution.js";

export { builtinSystems, isBuiltinSystem };

/**
 * Every system this server has, built-in and installed alike. A `Map` rather
 * than an object literal because its keys are not known until the registry has
 * been read, and because a missing key should be a question you have to ask
 * rather than an `undefined` that travels.
 */
const registry = new Map<SystemId, GameSystem>(Object.entries(builtinSystems));

export function allSystems(): GameSystem[] {
  return [...registry.values()];
}

export function systemIds(): SystemId[] {
  return [...registry.keys()];
}

export function hasSystem(system: SystemId): boolean {
  return registry.has(system);
}

export function findSystem(system: SystemId): GameSystem | undefined {
  return registry.get(system);
}

/** A null room preference follows the installed system, including after updates.
 * Preserve the existing invitation in systems with the Core Hero builder. */
export function characterWizardOnEntry(system: SystemId, override?: boolean | number | null): boolean | undefined {
  const definition = findSystem(system);
  if (!definition?.characterCreation && !definition?.coreHeroCreation && !definition?.dccAdvancement) return undefined;
  return override == null
    ? (definition.defaultCharacterWizardOnEntry ?? Boolean(definition.coreHeroCreation))
    : Boolean(override);
}

/** The definition, or a message naming what was asked for. */
export function systemOrThrow(system: SystemId): GameSystem {
  const definition = findSystem(system);
  if (!definition) throw new Error(`No such system: ${system}.`);
  return definition;
}

/** Registers an installed system, replacing one already held under that id. */
export function registerSystem(definition: GameSystem) {
  if (isBuiltinSystem(definition.id)) throw new Error(`Cannot replace built-in system: ${definition.id}.`);
  registry.set(definition.id, definition);
}

/** Removes an installed system. A built-in is never removed. */
export function unregisterSystem(system: SystemId) {
  if (isBuiltinSystem(system)) return false;
  return registry.delete(system);
}

/**
 * Validates a system id against what this server actually has, rather than
 * against a list compiled into it. This replaced `z.enum(SYSTEM_IDS)`, which
 * could not know about an installed system — and it is checked at request time,
 * so a system installed a minute ago is accepted without a restart.
 */
export const systemIdSchema = z.string().refine(
  (value) => registry.has(value),
  (value) => ({ message: `No such system: ${value}.` })
);

/** The advisory notes a sheet earns under its system's declared rules. */
export function characterWarningsFor(system: SystemId, sheet: Record<string, unknown>) {
  return evaluateCharacterWarnings(systemOrThrow(system).warningRules, sheet, system);
}

export function filterPlayerRules(markdown: string, gmOnlyHeadings: readonly string[]) {
  const blocked = new Set(gmOnlyHeadings.map((heading) => heading.trim().toLocaleLowerCase()));
  const visible: string[] = [];
  let hiddenLevel = 0;
  for (const line of markdown.split("\n")) {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (match) {
      const level = match[1].length;
      if (hiddenLevel && level <= hiddenLevel) hiddenLevel = 0;
      if (!hiddenLevel && blocked.has(match[2].trim().toLocaleLowerCase())) hiddenLevel = level;
    }
    if (!hiddenLevel) visible.push(line);
  }
  return visible.join("\n");
}

/** Keep only sections owned by enabled modules; descendants inherit their root. */
export function ownedRules(markdown: string, headings: readonly string[]) {
  const wanted = new Set(headings.map((heading) => heading.trim().toLocaleLowerCase()));
  const lines: string[] = [];
  let ownerLevel = 0;
  for (const line of markdown.split("\n")) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (ownerLevel && level <= ownerLevel) ownerLevel = 0;
      if (!ownerLevel && wanted.has(heading[2].trim().toLocaleLowerCase())) ownerLevel = level;
    }
    if (ownerLevel) lines.push(line);
  }
  return lines.join("\n");
}

function ruleDocuments(
  system: SystemId,
  configuration?: SystemConfiguration,
  role: "gm" | "player" = "gm",
  contentModuleIds?: readonly string[]
) {
  return ruleDocumentsFor(
    systemOrThrow(system),
    (file) => fs.readFileSync(systemRulesFile(system, file), "utf8"),
    configuration,
    role,
    contentModuleIds
  );
}

export function ruleDocumentsFor(
  definition: GameSystem,
  readMarkdown: (file: string) => string,
  configuration?: SystemConfiguration,
  role: "gm" | "player" = "gm",
  contentModuleIds?: readonly string[]
) {
  const resolved = definition.composition
    ? resolveSystemConfiguration(definition.composition, configuration)
    : undefined;
  const enabled = contentModuleIds ?? resolved?.contentModuleIds;
  return definition.sourceDocuments.flatMap((source) => {
    const owners = definition.contentModules.filter(
      (module) =>
        module.sourceDocumentId === source.id &&
        (!enabled || enabled.includes(module.id)) &&
        (role === "gm" || module.classification === "player")
    );
    if (enabled && !owners.length) return [];
    const markdown = readMarkdown(source.markdownFile);
    const headings = enabled ? owners.flatMap((owner) => [...owner.rootHeadings]) : undefined;
    const selected = headings ? ownedRules(markdown, headings) : markdown;
    return [
      {
        source,
        rawMarkdown: markdown,
        headings,
        markdown: role === "gm" ? selected : filterPlayerRules(selected, definition.gmOnlyHeadings)
      }
    ];
  });
}

export function systemMarkdown(
  system: SystemId,
  configuration?: SystemConfiguration,
  contentModuleIds?: readonly string[],
  role: "gm" | "player" = "gm"
) {
  return ruleDocuments(system, configuration, role, contentModuleIds)
    .map((document) => document.markdown)
    .join("\n\n");
}

export function systemTablesFile(system: SystemId) {
  const definition = systemOrThrow(system);
  const source = definition.sourceDocuments[0];
  if (!source?.tablesFile) throw new Error(`${definition.name} has no sourceDocument.tablesFile.`);
  return source.tablesFile;
}

const linkedRules = new Map<SystemId, Map<string, string>>();

export function forgetLinkedRules(system?: SystemId) {
  if (system === undefined) linkedRules.clear();
  else linkedRules.delete(system);
}

export function rulesMarkdown(system: SystemId, role: "gm" | "player", configuration?: SystemConfiguration) {
  const definition = systemOrThrow(system);
  const key = JSON.stringify([
    role,
    definition.composition ? resolveSystemConfiguration(definition.composition, configuration).cacheKey : "all"
  ]);
  const cache = linkedRules.get(system) ?? new Map<string, string>();
  let linked = cache.get(key);
  if (linked === undefined) {
    linked = ruleDocuments(system, configuration, role)
      .map(({ source, rawMarkdown, headings }) => {
        // Table offsets refer to the original source, before visibility filtering.
        let markdown = source.tablesFile
          ? substituteTableLinks(rawMarkdown, `system:${system}`, tablesForSetJson(system, source.tablesFile))
          : rawMarkdown;
        if (headings) markdown = ownedRules(markdown, headings);
        return role === "gm" ? markdown : filterPlayerRules(markdown, definition.gmOnlyHeadings);
      })
      .join("\n\n");
    cache.set(key, linked);
    linkedRules.set(system, cache);
  }
  return linked;
}
