import type { GameSystem, GroupPageDefinition, GroupSheetSection, GroupFieldDefinition } from "./index.js";
import { groupAssetDefinitions } from "./group-assets.js";
import { DIRECTOR_GROUP_PREFIX } from "./group-privacy.js";
import type {
  SystemCompositionModule,
  SystemMechanicVariant,
  resolveSystemConfiguration
} from "./system-composition.js";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function validateGroupPage(page: GroupPageDefinition) {
  const sections = new Set<string>();
  const fields = new Set<string>();
  for (const section of page.sections) {
    if (sections.has(section.id)) throw new Error(`Duplicate group section: ${section.id}.`);
    sections.add(section.id);
    for (const field of section.fields) {
      if (field.key.startsWith(DIRECTOR_GROUP_PREFIX) !== (section.visibility === "gm"))
        throw new Error(`Director group fields require the $director. prefix and a GM-only section: ${field.key}.`);
      if (fields.has(field.key)) throw new Error(`Duplicate group field: ${field.key}.`);
      fields.add(field.key);
      if (field.options && new Set(field.options.map((option) => option.value)).size !== field.options.length)
        throw new Error(`Duplicate group option: ${field.key}.`);
    }
  }
  const kinds = new Set<string>();
  for (const asset of page.groupAssets ?? []) {
    if (["party", "group", "obligations"].includes(asset.kind) || kinds.has(asset.kind))
      throw new Error(`Duplicate or reserved group asset kind: ${asset.kind}.`);
    kinds.add(asset.kind);
    if (asset.kind.length > 40) throw new Error(`Group asset kind is too long: ${asset.kind}.`);
    const profiles = new Set(asset.profiles?.map((profile) => profile.id));
    if (profiles.size !== (asset.profiles?.length ?? 0))
      throw new Error(`Duplicate group asset profile: ${asset.kind}.`);
    if (asset.defaultProfile && !profiles.has(asset.defaultProfile))
      throw new Error(`Unknown default asset profile: ${asset.kind}.`);
    for (const id of Object.values(asset.defaultProfilesByBase ?? {}))
      if (!profiles.has(id)) throw new Error(`Unknown default asset profile: ${asset.kind}/${id}.`);
    for (const sheet of [asset.sheet, ...(asset.profiles?.map((profile) => profile.sheet) ?? [])])
      validateGroupPage({ sections: sheet.sections });
  }
}

export function groupPageForConfiguration(system: GameSystem, resolved: ReturnType<typeof resolveSystemConfiguration>) {
  const page = composeGroupPage(
    resolved.base.groupPage ?? system.groupPage,
    resolved.modules,
    (system.composition?.mechanicVariants ?? []).filter(
      (variant) =>
        resolved.mechanics[variant.mechanic] === variant.variant &&
        variant.requires.every((id) => resolved.moduleIds.includes(id))
    )
  );
  if (!page) return page;
  return {
    ...page,
    groupAssets: groupAssetDefinitions(page).map((asset) => {
      if (!asset.profiles?.length) return asset;
      const profiles = asset.profiles.filter((profile) =>
        profile.requires.every((id) => resolved.moduleIds.includes(id))
      );
      if (!profiles.length) throw new Error(`No enabled rules profile for asset: ${asset.kind}.`);
      const preferred = asset.defaultProfilesByBase?.[resolved.base.id] ?? asset.defaultProfile;
      const defaultProfile =
        profiles.find((profile) => profile.id === preferred) ?? (profiles.length === 1 ? profiles[0] : undefined);
      return {
        ...asset,
        profiles,
        defaultProfilesByBase: undefined,
        defaultProfile: defaultProfile?.id,
        sheet: defaultProfile?.sheet ?? asset.sheet
      };
    })
  };
}

/** Compose every enabled room fragment. Conflicting declarations never acquire precedence. */
export function composeGroupPage(
  base: GroupPageDefinition | undefined,
  modules: readonly SystemCompositionModule[],
  variants: readonly SystemMechanicVariant[] = []
): GroupPageDefinition | undefined {
  variants = [...variants].sort((a, b) => `${a.mechanic}/${a.variant}`.localeCompare(`${b.mechanic}/${b.variant}`));
  const replacements = variants.flatMap((variant) => (variant.groupPage ? [variant.groupPage] : []));
  if (replacements.some((page) => !same(page, replacements[0])))
    throw new Error("Conflicting group page replacements.");
  const initial = replacements[0] ?? base;
  const fragments = [...modules].sort((a, b) => a.id.localeCompare(b.id));
  if (!initial && !fragments.some((module) => module.groupPage) && !variants.some((v) => v.groupPageChanges))
    return undefined;
  const page: GroupPageDefinition = structuredClone(initial ?? { sections: [] });
  validateGroupPage(page);
  const sections = new Map(page.sections.map((section) => [section.id, section]));
  const assets = new Map(groupAssetDefinitions(page).map((asset) => [asset.kind, asset]));
  for (const module of fragments) {
    const addition = module.groupPage;
    if (!addition) continue;
    validateGroupPage(addition);
    for (const section of addition.sections) {
      if (sections.has(section.id) && !same(sections.get(section.id), section))
        throw new Error(`Conflicting group section: ${section.id}.`);
      sections.set(section.id, structuredClone(section));
    }
    for (const key of ["hirelings", "obligations", "starshipSheet"] as const) {
      if (!addition[key]) continue;
      if (page[key] && !same(page[key], addition[key])) throw new Error(`Conflicting group feature: ${key}.`);
      Object.assign(page, { [key]: structuredClone(addition[key]) });
    }
    for (const asset of groupAssetDefinitions(addition)) {
      if (assets.has(asset.kind) && !same(assets.get(asset.kind), asset))
        throw new Error(`Conflicting group asset: ${asset.kind}.`);
      assets.set(asset.kind, structuredClone(asset));
    }
  }
  const removedSections = new Set(variants.flatMap((variant) => variant.groupPageChanges?.removeSections ?? []));
  const removedFields = new Set(variants.flatMap((variant) => variant.groupPageChanges?.removeFields ?? []));
  const sectionWrites = new Map<string, GroupSheetSection>();
  const fieldWrites = new Map<string, { sectionId: string; field: GroupFieldDefinition }>();
  for (const variant of variants) {
    for (const section of variant.groupPageChanges?.sections ?? []) {
      if (
        removedSections.has(section.id) ||
        (sectionWrites.has(section.id) && !same(sectionWrites.get(section.id), section))
      )
        throw new Error(`Conflicting group section replacement: ${section.id}.`);
      sectionWrites.set(section.id, section);
    }
    for (const entry of variant.groupPageChanges?.fields ?? []) {
      if (
        variants.some((other) => other !== variant && other.groupPageChanges?.removeFields?.includes(entry.field.key))
      )
        throw new Error(`Conflicting group field removal: ${entry.field.key}.`);
      if (
        removedSections.has(entry.sectionId) ||
        (fieldWrites.has(entry.field.key) && !same(fieldWrites.get(entry.field.key), entry))
      )
        throw new Error(`Conflicting group field replacement: ${entry.field.key}.`);
      fieldWrites.set(entry.field.key, entry);
    }
  }
  for (const id of removedSections) sections.delete(id);
  for (const [id, section] of sectionWrites) sections.set(id, structuredClone(section));
  for (const [id, section] of sections)
    sections.set(id, {
      ...section,
      fields: section.fields.filter((field) => !removedFields.has(field.key) && !fieldWrites.has(field.key))
    });
  for (const { sectionId, field } of fieldWrites.values()) {
    const section = sections.get(sectionId);
    if (!section) throw new Error(`Missing group section for field: ${sectionId}/${field.key}.`);
    const declared = sectionWrites.get(sectionId)?.fields.find((candidate) => candidate.key === field.key);
    if (declared && !same(declared, field)) throw new Error(`Conflicting group field replacement: ${field.key}.`);
    sections.set(sectionId, { ...section, fields: [...section.fields, structuredClone(field)] });
  }
  const keys = new Set<string>();
  for (const section of sections.values()) {
    for (const field of section.fields) {
      if (keys.has(field.key)) throw new Error(`Duplicate group field: ${field.key}.`);
      keys.add(field.key);
      const extensions = fragments.flatMap(
        (module) => module.groupFieldOptions?.filter((entry) => entry.key === field.key) ?? []
      );
      if (!extensions.length) continue;
      const additions = extensions.flatMap((entry) => entry.options);
      const removals = new Set(extensions.flatMap((entry) => entry.removeValues ?? []));
      if (!field.options) throw new Error(`Group option additions need an existing choice field: ${field.key}.`);
      const choices = new Map(field.options.map((option) => [option.value, option]));
      for (const option of additions) {
        if (removals.has(option.value))
          throw new Error(`Conflicting group option removal: ${field.key}/${option.value}.`);
        if (choices.has(option.value) && !same(choices.get(option.value), option))
          throw new Error(`Conflicting group option: ${field.key}/${option.value}.`);
        choices.set(option.value, structuredClone(option));
      }
      for (const value of removals) choices.delete(value);
      if (!choices.size) throw new Error(`Group choice field has no options: ${field.key}.`);
      // These are freshly cloned fields; no installed declaration is mutated.
      field.options = [...choices.values()];
      if (field.defaultValue !== undefined && !choices.has(String(field.defaultValue))) delete field.defaultValue;
    }
  }
  page.sections = [...sections.values()];
  if (assets.size) page.groupAssets = [...assets.values()];
  validateGroupPage(page);
  return page;
}
