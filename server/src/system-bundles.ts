import { zipSync, strFromU8, strToU8 } from "fflate";
import { z } from "zod";
import {
  SYSTEM_ID_PATTERN,
  type GameSystem,
  type SystemItemCatalog,
  type SystemTraitCatalog
} from "@devils-toys/shared";
import { gameSystemSchema } from "./system-schema.js";
import { refuseUnsafePaths } from "./zip-safety.js";
import { unzipBounded } from "./zip-memory.js";
import { config } from "./config.js";

/**
 * An installable system: one zip of JSON, Markdown and declared audio assets.
 *
 * Everything in here is data. Nothing read from a bundle is evaluated, imported,
 * or executed — the whole reason `characterWarnings` became `warningRules` was
 * so that a system could be described rather than programmed. A bundle that
 * contained JavaScript would simply have a file nothing reads.
 *
 * The layout:
 *
 *     manifest.json      what this is, and which system
 *     system.json        the GameSystem, as data
 *     items.json         the gear catalogue
 *     traits.json        what its weapon words mean
 *     rules/<file>.md    every file a sourceDocument names
 *     tables/<file>.json its extracted tables
 *     sounds/<file>     declared MP3, WAV or Ogg audio with credits in system.json
 */

/** Every newly written bundle uses this format; readers still accept v1. */
export const SYSTEM_BUNDLE_VERSION = 2;
export const SYSTEM_BUNDLE_APP = "devils-toys-system";

/** Release notes are shown at an install/update boundary, not a document store. */
export const MAX_SYSTEM_RELEASE_NOTES = 12;
export const MAX_SYSTEM_RELEASE_NOTE_LENGTH = 500;

/**
 * The release information the application works with after reading a marker or
 * manifest. `breaking` and `releaseNotes` are always present so every caller
 * gets one unambiguous answer from an older, unannotated release too.
 */
export interface SystemRelease {
  /** Optional because unversioned systems remain valid. */
  version?: string;
  breaking: boolean;
  releaseNotes: string[];
}

/** The author-facing form in devilsystem.json and manifest.json. */
export interface SystemReleaseInput {
  version?: string;
  breaking?: boolean;
  releaseNotes?: string[];
}

/**
 * Turns the sparse author form (and manifests written before release metadata
 * existed) into the complete form routes and storage helpers use.
 */
export function normalizeSystemRelease(release: SystemReleaseInput = {}): SystemRelease {
  return {
    ...(release.version === undefined ? {} : { version: release.version }),
    breaking: release.breaking ?? false,
    releaseNotes: [...(release.releaseNotes ?? [])]
  };
}

/** Writes the optional author form, avoiding noisy false/empty fields. */
export function systemReleaseFields(release: SystemReleaseInput = {}): SystemReleaseInput {
  const normalized = normalizeSystemRelease(release);
  return {
    ...(normalized.version === undefined ? {} : { version: normalized.version }),
    ...(normalized.breaking ? { breaking: true } : {}),
    ...(normalized.releaseNotes.length ? { releaseNotes: normalized.releaseNotes } : {})
  };
}

export interface SystemBundleManifest {
  bundleVersion: number;
  app: typeof SYSTEM_BUNDLE_APP;
  systemId: string;
  systemName: string;
  exportedAt: string;
  /** What the source documents say they are covered by, for the credits page. */
  licenses: string[];
  /** The system repository's release metadata, normalized after reading. */
  version?: string;
  breaking: boolean;
  releaseNotes: string[];
}

export interface SystemBundle {
  manifest: SystemBundleManifest;
  system: GameSystem;
  items: SystemItemCatalog;
  traits: SystemTraitCatalog;
  /** Markdown by the filename a source document names. */
  rules: Record<string, string>;
  /** Table set JSON by filename, unparsed — `readSetJson` validates it on read. */
  tables: Record<string, string>;
  sounds?: Record<string, Uint8Array>;
}

export interface SystemBundleContent {
  system: GameSystem;
  items: SystemItemCatalog;
  traits: SystemTraitCatalog;
  rules: Record<string, string>;
  tables: Record<string, string>;
  sounds?: Record<string, Uint8Array>;
}

const releaseNoteSchema = z
  .string()
  .max(MAX_SYSTEM_RELEASE_NOTE_LENGTH)
  .refine((note) => note.trim().length > 0, "Release notes cannot be blank.")
  .refine((note) => !/[\u0000-\u001f\u007f]/.test(note), "Release notes must be plain text.");

const releaseFieldsSchema = {
  breaking: z.boolean().optional(),
  releaseNotes: z.array(releaseNoteSchema).max(MAX_SYSTEM_RELEASE_NOTES).optional()
};

const manifestBaseSchema = z.object({
  bundleVersion: z.number().int().positive(),
  app: z.literal(SYSTEM_BUNDLE_APP),
  systemId: z.string(),
  systemName: z.string(),
  exportedAt: z.string(),
  licenses: z.array(z.string()),
  version: z.string().optional()
});

/** v1 had no release metadata, so it must not be silently ignored. */
const manifestV1Schema = manifestBaseSchema.extend({ bundleVersion: z.literal(1) }).strict();
const manifestV2Schema = manifestBaseSchema
  .extend({ bundleVersion: z.literal(2), ...releaseFieldsSchema })
  .strict()
  .superRefine((manifest, context) => {
    if (manifest.breaking && !manifest.releaseNotes?.length)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["releaseNotes"],
        message: "A breaking release needs at least one release note."
      });
  });

const manifestSchema = z.union([manifestV1Schema, manifestV2Schema]).transform((manifest) => ({
  ...manifest,
  ...normalizeSystemRelease(manifest)
}));

const MAX_SYSTEM_BUNDLE_ENTRIES = 100;
const MAX_SYSTEM_BUNDLE_BYTES = config.systemUploadLimitMb * 1024 * 1024;

/**
 * Five things in a system are namespaced by its id, and all five move together
 * or the result installs and then misbehaves quietly: the id, each content
 * module's id, the `provides` and `requires` that reference those ids, each
 * module's storage namespace, and every item id in the catalogue.
 *
 * Table anchors need no rewriting — `rulesMarkdown` mints them from the system
 * id at read time, so they follow on their own.
 */
export function renameSystem(content: SystemBundleContent, nextId: string, nextName?: string): SystemBundleContent {
  const previous = content.system.id;
  if (!SYSTEM_ID_PATTERN.test(nextId)) throw new Error(`"${nextId}" is not a usable system id.`);
  if (nextId === previous) return content;

  // A module id and the capability it provides are two different namespaces
  // that happen to look alike: Cairn's module provides "cairn/core" while CWN's
  // provides "without-number/core@1". Only the part naming the system moves.
  const renameReference = (value: string) =>
    value === previous || value.startsWith(`${previous}/`) ? `${nextId}${value.slice(previous.length)}` : value;
  const renameNamespace = (value: string) =>
    value === previous || value.startsWith(`${previous}.`) ? `${nextId}${value.slice(previous.length)}` : value;

  const renameField = (field: import("@devils-toys/shared").CharacterFieldDefinition) => ({
    ...field,
    ...(field.options
      ? { options: field.options.map((option) => ({ ...option, value: renameReference(option.value) })) }
      : {}),
    ...(typeof field.defaultValue === "string" ? { defaultValue: renameReference(field.defaultValue) } : {})
  });
  const renameSection = (section: GameSystem["characterSheet"]["sections"][number]) => ({
    ...section,
    fields: section.fields.map(renameField)
  });
  const renameSheet = (sheet: GameSystem["characterSheet"]) => ({
    ...sheet,
    sections: sheet.sections.map(renameSection)
  });
  const renameGroup = (page: NonNullable<GameSystem["groupPage"]>) => ({
    ...page,
    sections: page.sections.map(renameSection),
    ...(page.hirelings ? { hirelings: { ...page.hirelings, sheet: renameSheet(page.hirelings.sheet) } } : {}),
    ...(page.starshipSheet ? { starshipSheet: renameSheet(page.starshipSheet) } : {}),
    ...(page.groupAssets
      ? {
          groupAssets: page.groupAssets.map((asset) => ({
            ...asset,
            sheet: renameSheet(asset.sheet),
            ...(asset.defaultProfile ? { defaultProfile: renameReference(asset.defaultProfile) } : {}),
            ...(asset.defaultProfilesByBase
              ? {
                  defaultProfilesByBase: Object.fromEntries(
                    Object.entries(asset.defaultProfilesByBase).map(([key, value]) => [
                      renameReference(key),
                      renameReference(value)
                    ])
                  )
                }
              : {}),
            ...(asset.profiles
              ? {
                  profiles: asset.profiles.map((profile) => ({
                    ...profile,
                    id: renameReference(profile.id),
                    requires: profile.requires.map(renameReference),
                    sheet: renameSheet(profile.sheet)
                  }))
                }
              : {})
          }))
        }
      : {})
  });
  const system: GameSystem = {
    ...content.system,
    id: nextId,
    sourceDocuments: content.system.sourceDocuments.map((source) => ({
      ...source,
      ...(source.tablesRequires ? { tablesRequires: source.tablesRequires.map(renameReference) } : {})
    })),
    characterSheet: renameSheet(content.system.characterSheet),
    ...(content.system.groupPage ? { groupPage: renameGroup(content.system.groupPage) } : {}),
    ...(nextName ? { name: nextName } : {}),
    contentModules: content.system.contentModules.map((module) => ({
      ...module,
      id: renameReference(module.id),
      storageNamespace: renameNamespace(module.storageNamespace),
      provides: module.provides.map(renameReference),
      requires: module.requires.map(renameReference),
      ...(module.conflictsWith ? { conflictsWith: module.conflictsWith.map(renameReference) } : {})
    }))
  };

  const renameChoices = (values: Record<string, string> | undefined) =>
    values &&
    Object.fromEntries(Object.entries(values).map(([key, value]) => [renameReference(key), renameReference(value)]));
  if (system.composition)
    system.composition = {
      ...system.composition,
      defaultBase: renameReference(system.composition.defaultBase),
      bases: system.composition.bases.map((base) => ({
        ...base,
        id: renameReference(base.id),
        modules: base.modules.map(renameReference),
        ...(base.characterSheet ? { characterSheet: renameSheet(base.characterSheet) } : {}),
        ...(base.groupPage ? { groupPage: renameGroup(base.groupPage) } : {}),
        ...(base.characterRequires ? { characterRequires: base.characterRequires.map(renameReference) } : {}),
        ...(base.mechanics ? { mechanics: renameChoices(base.mechanics) } : {})
      })),
      modules: system.composition.modules.map((module) => ({
        ...module,
        id: renameReference(module.id),
        requires: module.requires.map(renameReference),
        contentModules: module.contentModules.map(renameReference),
        ...(module.groupPage ? { groupPage: renameGroup(module.groupPage) } : {}),
        ...(module.groupFieldOptions
          ? {
              groupFieldOptions: module.groupFieldOptions.map((entry) => ({
                ...entry,
                options: entry.options.map((option) => ({ ...option, value: renameReference(option.value) })),
                ...(entry.removeValues ? { removeValues: entry.removeValues.map(renameReference) } : {})
              }))
            }
          : {}),
        ...(module.characterSheet
          ? {
              characterSheet: {
                ...module.characterSheet,
                ...(module.characterSheet.sections
                  ? { sections: module.characterSheet.sections.map(renameSection) }
                  : {})
              }
            }
          : {}),
        ...(module.conflictsWith ? { conflictsWith: module.conflictsWith.map(renameReference) } : {}),
        ...(module.mechanics
          ? {
              mechanics: module.mechanics.map((mechanic) => ({
                ...mechanic,
                id: renameReference(mechanic.id),
                variant: renameReference(mechanic.variant)
              }))
            }
          : {}),
        ...(module.characterOptions
          ? {
              characterOptions: module.characterOptions.map((option) => ({
                ...option,
                id: renameReference(option.id),
                requires: option.requires.map(renameReference)
              }))
            }
          : {})
      })),
      ...(system.composition.mechanicVariants
        ? {
            mechanicVariants: system.composition.mechanicVariants.map((variant) => ({
              ...variant,
              mechanic: renameReference(variant.mechanic),
              variant: renameReference(variant.variant),
              requires: variant.requires.map(renameReference),
              ...(variant.groupPage ? { groupPage: renameGroup(variant.groupPage) } : {}),
              ...(variant.groupPageChanges
                ? {
                    groupPageChanges: {
                      ...variant.groupPageChanges,
                      ...(variant.groupPageChanges.sections
                        ? { sections: variant.groupPageChanges.sections.map(renameSection) }
                        : {}),
                      ...(variant.groupPageChanges.fields
                        ? {
                            fields: variant.groupPageChanges.fields.map((entry) => ({
                              ...entry,
                              field: renameField(entry.field)
                            }))
                          }
                        : {})
                    }
                  }
                : {}),
              ...(variant.characterSheet
                ? {
                    characterSheet: {
                      ...variant.characterSheet,
                      ...(variant.characterSheet.sections
                        ? { sections: variant.characterSheet.sections.map(renameSection) }
                        : {}),
                      ...(variant.characterSheet.fields
                        ? {
                            fields: variant.characterSheet.fields.map((entry) => ({
                              ...entry,
                              field: renameField(entry.field)
                            }))
                          }
                        : {})
                    }
                  }
                : {})
            }))
          }
        : {}),
      ...(system.composition.modes
        ? {
            modes: system.composition.modes.map((mode) => ({
              ...mode,
              id: renameReference(mode.id),
              moduleId: renameReference(mode.moduleId),
              default: renameReference(mode.default),
              choices: mode.choices.map((choice) => ({
                ...choice,
                id: renameReference(choice.id),
                ...(choice.characterResolutions
                  ? { characterResolutions: renameChoices(choice.characterResolutions) }
                  : {}),
                ...(choice.characterLink
                  ? {
                      characterLink: {
                        ...choice.characterLink,
                        ...(choice.characterLink.characterResolutions
                          ? { characterResolutions: renameChoices(choice.characterLink.characterResolutions) }
                          : {})
                      }
                    }
                  : {})
              }))
            }))
          }
        : {})
    };
  if (system.entryCatalogues)
    system.entryCatalogues = system.entryCatalogues.map((catalogue) => ({
      ...catalogue,
      options: catalogue.options.map((option) => ({
        ...option,
        id: renameReference(option.id),
        ...(option.requires ? { requires: option.requires.map(renameReference) } : {}),
        ...(option.providers ? { providers: option.providers.map(renameReference) } : {})
      }))
    }));
  if (system.coreHeroCreation) {
    const creation = system.coreHeroCreation;
    system.coreHeroCreation = {
      ...creation,
      roles: creation.roles.map((role) => ({
        ...role,
        id: renameReference(role.id),
        feats: role.feats.map(renameReference)
      })),
      tropes: creation.tropes.map((trope) => ({
        ...trope,
        id: renameReference(trope.id),
        feats: trope.feats.map(renameReference)
      })),
      feats: creation.feats.map((feat) => ({ ...feat, catalogueId: renameReference(feat.catalogueId) })),
      youngFeat: renameReference(creation.youngFeat)
    };
  }
  if (system.npcCatalog.entries)
    system.npcCatalog = {
      ...system.npcCatalog,
      entries: system.npcCatalog.entries.map((entry) => ({
        ...entry,
        id: renameReference(entry.id),
        ...(entry.requires ? { requires: entry.requires.map(renameReference) } : {})
      }))
    };

  // Item ids are `<system>/<slug>`, built by `itemId`. They are stored per room
  // in `room_items`, so an unrewritten one cannot collide — but it would be a
  // lie, and `seedItemCatalog` reads the prefix to decide what is already held.
  // A hand-added entry whose id was never namespaced is left exactly as it is.
  const renameItemId = (id: string) => (id.startsWith(`${previous}/`) ? `${nextId}${id.slice(previous.length)}` : id);
  const lists: SystemItemCatalog["lists"] = Object.fromEntries(
    Object.entries(content.items.lists).map(([key, entries]) => [
      key,
      entries.map((item) => ({
        ...item,
        id: renameItemId(item.id),
        ...(item.requires ? { requires: item.requires.map(renameReference) } : {})
      }))
    ])
  );

  return {
    system,
    items: {
      ...content.items,
      system: nextId,
      lists,
      ...(content.items.retired?.length ? { retired: content.items.retired.map(renameItemId) } : {})
    },
    traits: { ...content.traits, system: nextId },
    rules: content.rules,
    tables: Object.fromEntries(
      Object.entries(content.tables).map(([file, json]) => {
        const document = JSON.parse(json) as {
          tables: { id: string; requires?: string[]; rows: { nextTableId?: string }[] }[];
        };
        document.tables = document.tables.map((table) => ({
          ...table,
          id: renameReference(table.id),
          ...(table.requires ? { requires: table.requires.map(renameReference) } : {}),
          rows: table.rows.map((row) => ({
            ...row,
            ...(row.nextTableId ? { nextTableId: renameReference(row.nextTableId) } : {})
          }))
        }));
        return [file, JSON.stringify(document, null, 2) + "\n"];
      })
    ),
    sounds: content.sounds
  };
}

export function buildSystemBundle(
  content: SystemBundleContent,
  release: SystemReleaseInput = {},
  buildDate?: Date
): Uint8Array {
  const { system, items, traits, rules, tables } = content;
  const manifest = {
    bundleVersion: SYSTEM_BUNDLE_VERSION,
    app: SYSTEM_BUNDLE_APP,
    systemId: system.id,
    systemName: system.name,
    exportedAt: (buildDate ?? new Date()).toISOString(),
    licenses: [
      ...new Set([
        ...system.sourceDocuments.map((source) => source.license),
        ...(system.sounds ?? []).map((sound) => sound.license)
      ])
    ],
    ...systemReleaseFields(release)
  };

  const files: Record<string, Uint8Array> = {
    "manifest.json": strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
    "system.json": strToU8(`${JSON.stringify(system, null, 2)}\n`),
    "items.json": strToU8(`${JSON.stringify(items, null, 2)}\n`),
    "traits.json": strToU8(`${JSON.stringify(traits, null, 2)}\n`)
  };
  const encodeText = (text: string) => strToU8(buildDate ? text.replace(/\r\n/g, "\n") : text);
  for (const [name, markdown] of Object.entries(rules)) files[`rules/${name}`] = encodeText(markdown);
  for (const [name, json] of Object.entries(tables)) files[`tables/${name}`] = encodeText(json);
  for (const [name, bytes] of Object.entries(content.sounds ?? {})) files[`sounds/${name}`] = bytes;
  // ZIP stores local wall time. A fixed representable date keeps release bytes
  // stable across time zones while the manifest carries the source timestamp.
  return zipSync(files, { level: 6, mtime: buildDate ? new Date(1980, 0, 1) : new Date() });
}

/**
 * Re-exported because a repository checkout and a fetched tarball are read
 * through this module too, and the zip-slip check is the one thing all three of
 * them owe. It lives in `zip-safety.ts` now, beside the archive reader a campaign
 * needs and a system does not.
 */
export { refuseUnsafePaths };

/** The four places a bundle keeps files, and nothing else. */
const ALLOWED_ENTRY =
  /^(manifest\.json|system\.json|items\.json|traits\.json|(rules|tables)\/[^/]+|sounds\/[a-z0-9][a-z0-9_-]*\.(mp3|wav|ogg))$/;

export function refuseUnsafeEntries(names: readonly string[]) {
  refuseUnsafePaths(names);
  for (const name of names) {
    const normalized = name.replace(/\\/g, "/");
    if (normalized.endsWith("/")) continue;
    if (!ALLOWED_ENTRY.test(normalized))
      throw new Error(`The bundle holds "${name}", which is not one of the files a system bundle may carry.`);
  }
}

function readJson<T>(files: Record<string, Uint8Array>, name: string, what: string): T {
  const file = files[name];
  if (!file) throw new Error(`The bundle has no ${name}, so it is not a system bundle.`);
  try {
    return JSON.parse(strFromU8(file)) as T;
  } catch {
    throw new Error(`The bundle's ${name} could not be read as JSON, so ${what} cannot be checked.`);
  }
}

/**
 * Everything a system is made of, read out of a map of files and checked against
 * itself. Shared by the two things that carry a system: a bundle zip, and a
 * repository checkout — which is the same set of files with the repo's own
 * furniture around them.
 *
 * `source` names what is being read, so a message an author has to act on says
 * "the repository's items.json" when that is what they are looking at.
 */
export function systemContentFromFiles(files: Record<string, Uint8Array>, source: string): SystemBundleContent {
  const parsed = gameSystemSchema.safeParse(readJson(files, "system.json", "the system definition"));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    throw new Error(`The ${source}'s system.json is not a valid system — ${where}${issue.message}`);
  }
  const system = parsed.data as GameSystem;

  const items = readJson<SystemItemCatalog>(files, "items.json", "the item catalogue");
  const traits = readJson<SystemTraitCatalog>(files, "traits.json", "the trait catalogue");
  if (items.system !== system.id)
    throw new Error(`The ${source}'s items.json belongs to "${items.system}", not to "${system.id}".`);
  if (traits.system !== system.id)
    throw new Error(`The ${source}'s traits.json belongs to "${traits.system}", not to "${system.id}".`);
  const moduleIds = new Set(system.composition?.modules.map((module) => module.id));
  for (const item of Object.values(items.lists).flat())
    if (
      item.requires !== undefined &&
      (!Array.isArray(item.requires) || item.requires.some((id) => typeof id !== "string" || !moduleIds.has(id)))
    )
      throw new Error(`The item ${item.id} names an unknown module dependency.`);

  const rules: Record<string, string> = {};
  const tables: Record<string, string> = {};
  for (const [name, bytes] of Object.entries(files)) {
    if (name.startsWith("rules/")) rules[name.slice("rules/".length)] = strFromU8(bytes);
    if (name.startsWith("tables/")) tables[name.slice("tables/".length)] = strFromU8(bytes);
  }

  for (const document of system.sourceDocuments) {
    if (!rules[document.markdownFile])
      throw new Error(`The ${source} names rules/${document.markdownFile} but does not contain it.`);
    if (document.tablesFile && !tables[document.tablesFile])
      throw new Error(`The ${source} names tables/${document.tablesFile} but does not contain it.`);
  }

  const sounds: Record<string, Uint8Array> = {};
  for (const sound of system.sounds ?? []) {
    const bytes = files[`sounds/${sound.file}`];
    if (!bytes) throw new Error(`The ${source} names sounds/${sound.file} but does not contain it.`);
    const prefix = new TextDecoder().decode(bytes.slice(0, 12));
    const valid = sound.file.endsWith(".mp3")
      ? prefix.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224)
      : sound.file.endsWith(".wav")
        ? prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WAVE"
        : prefix.startsWith("OggS");
    if (!valid) throw new Error(`sounds/${sound.file} is not a supported audio file.`);
    sounds[sound.file] = bytes;
  }
  for (const name of Object.keys(files)) {
    if (name.startsWith("sounds/") && !name.endsWith("/") && !sounds[name.slice(7)])
      throw new Error(`The ${source} contains undeclared sound ${name}.`);
  }
  const soundIds = new Set((system.sounds ?? []).map((sound) => sound.id));
  for (const section of system.characterSheet.sections)
    for (const field of section.fields) {
      if (field.meter?.check) {
        if (field.kind !== "number" || field.meter.presentation !== "cylinder")
          throw new Error(`The check ${field.key} needs a numeric cylinder meter.`);
        for (const id of [field.meter.check.successSound, field.meter.check.failureSound])
          if (!soundIds.has(id)) throw new Error(`The check ${field.key} names an unknown sound ${id}.`);
      }
      if (field.meter?.spinSound && !soundIds.has(field.meter.spinSound))
        throw new Error(`The meter ${field.key} names an unknown sound ${field.meter.spinSound}.`);
    }
  return { system, items, traits, rules, tables, ...(Object.keys(sounds).length ? { sounds } : {}) };
}

/**
 * Reads a bundle, refusing anything that is not one rather than half-installing
 * it. Nothing here touches the filesystem: a caller gets a complete, validated
 * bundle in memory or an error naming what is wrong with it.
 */
export function readSystemBundle(archive: Uint8Array): SystemBundle {
  if (archive.byteLength > MAX_SYSTEM_BUNDLE_BYTES)
    throw new Error("That system bundle is larger than this server accepts.");
  const files = unzipBounded(archive, MAX_SYSTEM_BUNDLE_BYTES, MAX_SYSTEM_BUNDLE_ENTRIES, refuseUnsafeEntries);

  const rawManifest = readJson<unknown>(files, "manifest.json", "the bundle");
  if (!rawManifest || typeof rawManifest !== "object" || (rawManifest as { app?: unknown }).app !== SYSTEM_BUNDLE_APP)
    throw new Error("That archive was not written as a system bundle by this application.");
  const bundleVersion = (rawManifest as { bundleVersion?: unknown }).bundleVersion;
  if (typeof bundleVersion === "number" && bundleVersion > SYSTEM_BUNDLE_VERSION)
    throw new Error(`That bundle was written by a newer version (${bundleVersion}). Update this application first.`);
  const manifestResult = manifestSchema.safeParse(rawManifest);
  if (!manifestResult.success) throw new Error("The bundle's manifest.json is not a valid system bundle manifest.");
  const manifest = manifestResult.data;

  const content = systemContentFromFiles(files, "bundle");
  if (manifest.systemId !== content.system.id)
    throw new Error(
      `The bundle's manifest names "${manifest.systemId}" but its system.json is "${content.system.id}".`
    );

  return { manifest, ...content };
}
