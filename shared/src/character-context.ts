import type { CharacterSheetDefinition, GameSystem } from "./index.js";
import {
  composeCharacterSheet,
  resolveSystemConfiguration,
  type SystemConfiguration,
  type SystemMechanicVariant
} from "./system-composition.js";

export interface CharacterRuleContext {
  profile: string;
  modules: string[];
  resolutions: Record<string, string>;
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

export function characterEntryChoices(system: GameSystem, configuration?: SystemConfiguration) {
  const enabled = new Set(
    system.composition ? resolveSystemConfiguration(system.composition, configuration).moduleIds : []
  );
  return Object.fromEntries(
    (system.entryCatalogues ?? []).map((catalogue) => [
      catalogue.fieldKey,
      catalogue.options.filter(
        (option) =>
          (option.requires ?? []).every((id) => enabled.has(id)) &&
          (!option.providers || option.providers.some((id) => enabled.has(id)))
      )
    ])
  );
}

export function newCharacterRuleContext(
  system: GameSystem,
  configuration?: SystemConfiguration,
  profileId?: string
): CharacterRuleContext | undefined {
  if (!system.composition) return undefined;
  const world = resolveSystemConfiguration(system.composition, configuration);
  const profile = system.composition.bases.find((base) => base.id === (profileId ?? world.base.id));
  if (!profile) throw new Error("Unknown character rules profile.");
  return {
    profile: profile.id,
    modules: [],
    resolutions: {
      ...(profileId && profileId !== world.base.id ? profile.mechanics : world.mechanics),
      ...world.characterResolutions
    }
  };
}

/** Legacy sheets are interpreted from their own fields, never from their current room. */
export function inferredCharacterContext(
  system: GameSystem,
  sheet: Record<string, unknown>
): CharacterRuleContext | undefined {
  const composition = system.composition;
  if (!composition) return undefined;
  const profiles = composition.bases;
  const keys = (profile: (typeof profiles)[number]) =>
    (profile.characterSheet ?? system.characterSheet).sections.flatMap((section) =>
      section.fields.map((field) => field.key)
    );
  const scores = profiles.map((profile) => ({
    profile,
    score: (
      profile.characterSignature ??
      keys(profile).filter((key) => profiles.every((other) => other.id === profile.id || !keys(other).includes(key)))
    ).filter((key) => Object.hasOwn(sheet, key) && sheet[key] !== "" && sheet[key] !== null).length
  }));
  const best = Math.max(...scores.map((entry) => entry.score));
  const matches = scores.filter((entry) => entry.score === best && best > 0);
  const profile =
    matches.length === 1 ? matches[0].profile : profiles.find((entry) => entry.id === composition.defaultBase)!;
  return { profile: profile.id, modules: [], resolutions: { ...profile.mechanics } };
}

export function applyMechanicSheet(
  base: CharacterSheetDefinition,
  changes: NonNullable<SystemMechanicVariant["characterSheet"]>
): CharacterSheetDefinition {
  let sections = base.sections
    .filter((section) => !changes.removeSections?.includes(section.id))
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) => !changes.removeFields?.includes(field.key))
    }));
  for (const section of changes.sections ?? []) {
    sections = sections.filter((candidate) => candidate.id !== section.id);
    sections.push({ ...section, fields: [...section.fields] });
  }
  for (const { sectionId, field } of changes.fields ?? []) {
    const section = sections.find((entry) => entry.id === sectionId);
    if (!section) throw new Error(`Mechanic field ${field.key} needs section ${sectionId}.`);
    section.fields = [...section.fields.filter((entry) => entry.key !== field.key), field];
  }
  let layout = base.layout;
  if (layout?.kind === "folio") {
    layout = { ...layout, stats: [...layout.stats], main: [...layout.main], aside: [...layout.aside] };
    for (const placement of changes.placements ?? [])
      if (!layout[placement.region].includes(placement.sectionId))
        layout[placement.region] = [...layout[placement.region], placement.sectionId];
  }
  return { ...base, sections, layout };
}

export function resolveCharacterContext(
  system: GameSystem,
  configuration: SystemConfiguration | undefined,
  sheet: Record<string, unknown>,
  input?: CharacterRuleContext
) {
  const selectedEntries = (system.entryCatalogues ?? []).flatMap((catalogue) => {
    const values = sheet[catalogue.fieldKey];
    if (!Array.isArray(values)) return [];
    return values.flatMap((value) => {
      if (!value || typeof value !== "object" || !Object.hasOwn(value, "catalogueId")) return [];
      const option = catalogue.options.find((option) => option.id === value.catalogueId);
      if (!option) throw new Error(`Unknown catalogue entry in ${catalogue.fieldKey}.`);
      return [option];
    });
  });
  const composition = system.composition;
  if (!composition)
    return {
      context: undefined,
      sheetDefinition: system.characterSheet,
      requiredModules: [] as string[],
      missingModules: [] as string[],
      mechanics: {} as Record<string, string>
    };
  const world = resolveSystemConfiguration(composition, configuration);
  const context = input ?? inferredCharacterContext(system, sheet)!;
  const profile = composition.bases.find((entry) => entry.id === context.profile);
  if (!profile) throw new Error(`Unknown character rules profile: ${context.profile}.`);
  const byId = new Map(composition.modules.map((module) => [module.id, module]));
  const required = new Set<string>();
  const include = (id: string) => {
    if (required.has(id)) return;
    const module = byId.get(id);
    if (!module) throw new Error(`Unknown character dependency: ${id}.`);
    required.add(id);
    for (const dependency of module.requires) include(dependency);
  };
  for (const id of [...(profile.characterRequires ?? profile.modules), ...context.modules]) include(id);
  for (const module of composition.modules) {
    if (!module.characterSheet?.protect) continue;
    const populated = module.characterSheet.sections?.some((section) =>
      section.fields.some(({ key }) => {
        const value = sheet[key];
        return Array.isArray(value) ? value.length > 0 : Boolean(value);
      })
    );
    if (populated) include(module.id);
  }
  const allOptions = composition.modules.flatMap((module) =>
    (module.characterOptions ?? []).map((option) => ({ ...option, moduleId: module.id }))
  );
  const optionMatches = (field: string, value: unknown) => {
    if (typeof value !== "string" || !value) return [];
    const candidates = allOptions.filter((option) => option.fieldKey === field);
    const exact = candidates.find((option) => option.id === value);
    return exact ? [exact] : candidates.filter((option) => option.aliases?.includes(value));
  };
  const resolveOption = (field: string, value: unknown) => {
    const matches = optionMatches(field, value);
    if (matches.length > 1) throw new Error(`${field} has an ambiguous legacy option: ${value}.`);
    return matches[0];
  };
  const baseFields = [...new Set(allOptions.map((option) => option.fieldKey))];
  const activeOptions = baseFields.flatMap((field) => {
    // Only the initial option is needed to determine which fields are hidden.
    // Ambiguous aliases are checked below for fields that remain active.
    const matches = optionMatches(field, sheet[field]);
    return matches.length === 1 ? matches : [];
  });
  const combined = new Map(
    activeOptions.filter((option) => option.combinesWith).map((option) => [option.fieldKey, option.combinesWith!])
  );
  const hidden = new Set(
    [...combined.values()].flatMap((choice) => [choice.fieldKey, ...(choice.additionalFields ?? [])])
  );
  const extra = activeOptions.flatMap((option) => (option.additionalChoice ? [option.additionalChoice] : []));
  const sources = new Map(baseFields.map((field) => [field, field]));
  for (const choice of extra) sources.set(choice.key, choice.fieldKey);
  for (const [field, source] of sources) {
    if (hidden.has(field)) continue;
    const value = sheet[field];
    if (value === undefined || value === "") continue;
    const option = resolveOption(source, value);
    if (!option) throw new Error(`${field} is not a declared character option.`);
    include(option.moduleId);
    for (const id of option.requires) include(id);
  }
  const mechanics = { ...profile.mechanics, ...context.resolutions };
  for (const option of selectedEntries) {
    for (const id of option.requires ?? []) include(id);
    if (option.providers?.length === 1) include(option.providers[0]);
  }
  const patches: SystemMechanicVariant[] = [];
  for (const [mechanic, value] of Object.entries(mechanics)) {
    const variant = composition.mechanicVariants?.find(
      (entry) => entry.mechanic === mechanic && entry.variant === value
    );
    if (variant) {
      for (const id of variant.requires) include(id);
      patches.push(variant);
    } else if (
      !world.modules.some((module) =>
        module.mechanics?.some((entry) => entry.id === mechanic && entry.variant === value)
      )
    ) {
      throw new Error(`Unavailable character mechanic: ${mechanic}/${value}.`);
    }
  }
  // Resolve interchangeable providers after fixed dependencies. Use catalogue
  // IDs so rearranging the entries on a sheet cannot change its admission.
  const enabled = new Set(world.moduleIds);
  for (const option of selectedEntries.sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)))) {
    const providers = option.providers;
    if (!providers || providers.length < 2 || providers.some((id) => required.has(id))) continue;
    include(providers.find((id) => enabled.has(id)) ?? providers[0]);
  }
  const modules = world.modules.filter(
    (module) => module.characterSheet?.scope !== "character" || required.has(module.id)
  );
  // A profile's own requirements must be present for rendering even when admission
  // fails, so management can explain an incompatible travelling character.
  for (const id of required) if (!modules.some((module) => module.id === id)) modules.push(byId.get(id)!);
  let definition = composeCharacterSheet(profile.characterSheet ?? system.characterSheet, modules);
  for (const variant of patches.sort((a, b) => a.mechanic.localeCompare(b.mechanic)))
    if (variant.characterSheet) definition = applyMechanicSheet(definition, variant.characterSheet);
  const defaults = new Map<string, string | number | boolean>();
  for (const module of modules) {
    for (const [key, value] of Object.entries(module.characterSheet?.defaultValues ?? {})) {
      if (defaults.has(key) && defaults.get(key) !== value)
        throw new Error(`Conflicting starting values for character field ${key}.`);
      defaults.set(key, value);
    }
  }
  const checkedFields = new Set(
    definition.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.kind === "checkbox" && !hidden.has(field.key) && sheet[field.key] === true)
      .map((field) => field.key)
  );
  const markerOverrides = modules
    .flatMap((module) => module.characterSheet?.meterMarkerOverrides ?? [])
    .filter((marker) => checkedFields.has(marker.whenChecked));
  // A second editor can activate a previously absent section through a catalogue choice.
  // Both editors must track its old values, even if the fields aren't rendered yet.
  const protectedFields = world.modules.flatMap((module) =>
    module.characterSheet?.protect
      ? (module.characterSheet.sections?.flatMap((section) =>
          section.fields.map(({ key, label }) => ({ key, label }))
        ) ?? [])
      : []
  );
  definition = {
    ...definition,
    ...(protectedFields.length && { protectedFields }),
    sections: definition.sections.map((section) => ({
      ...section,
      fields: section.fields
        .filter((field) => !hidden.has(field.key))
        .flatMap((field) => [
          combined.has(field.key) ? { ...field, label: combined.get(field.key)!.label } : field,
          ...extra
            .filter((choice) => choice.fieldKey === field.key)
            .map((choice) => ({ ...field, key: choice.key, label: choice.label }))
        ])
        .map((field) => {
          const defaultValue = defaults.get(field.key);
          if (defaultValue !== undefined) field = { ...field, defaultValue };
          if (field.meter) {
            const replacements = new Map(
              markerOverrides
                .filter((marker) => marker.fieldKey === field.key)
                .map(({ at, label, reminder }) => [at, { at, label, reminder }])
            );
            if (replacements.size) {
              const markers = (field.meter.markers ?? []).filter((marker) => !replacements.has(marker.at));
              markers.push(...replacements.values());
              field = { ...field, meter: { ...field.meter, markers: markers.sort((a, b) => a.at - b.at) } };
            }
          }
          const source = sources.get(field.key);
          if (!source) return field;
          const options = world.characterOptions.filter((option) => option.fieldKey === source);
          const labelCounts = new Map<string, number>();
          for (const option of options) labelCounts.set(option.label, (labelCounts.get(option.label) ?? 0) + 1);
          const choice = (option: (typeof options)[number], value = option.id) => ({
            value,
            label:
              option.sourceLabel && labelCounts.get(option.label)! > 1
                ? `${option.label} (${option.sourceLabel})`
                : option.label,
            ...(option.rulesQuery && { rulesQuery: option.rulesQuery })
          });
          const choices = options.map((option) => choice(option));
          const saved = sheet[field.key];
          if (typeof saved === "string" && !choices.some((entry) => entry.value === saved)) {
            const selected = resolveOption(source, saved);
            if (selected && options.some((option) => option.id === selected.id)) choices.push(choice(selected, saved));
          }
          return { ...field, options: choices };
        })
    }))
  };
  return {
    context: {
      profile: profile.id,
      modules: sorted(context.modules),
      resolutions: Object.fromEntries(Object.entries(mechanics).sort())
    },
    sheetDefinition: definition,
    requiredModules: sorted(required),
    missingModules: sorted([...required].filter((id) => !world.moduleIds.includes(id))),
    mechanics
  };
}
