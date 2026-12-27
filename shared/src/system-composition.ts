import type {
  CharacterSheetDefinition,
  CharacterSheetSection,
  CharacterListDefinition,
  DiceRules,
  FreeRollRules,
  GroupPageDefinition
} from "./index.js";

export interface SystemConfiguration {
  base: string;
  modules: string[];
  resolutions: Record<string, string>;
  modes?: Record<string, string>;
}

export interface SystemCompositionModule {
  freeRoll?: FreeRollRules;
  id: string;
  label: string;
  kind: "base" | "book" | "flick" | "crossover" | "role" | "mechanic";
  requires: string[];
  conflictsWith?: string[];
  contentModules: string[];
  crossoverOnly?: boolean;
  mechanics?: { id: string; variant: string; scope: "room" | "character" }[];
  characterOptions?: {
    id: string;
    label: string;
    fieldKey: string;
    requires: string[];
    aliases?: string[];
    rulesQuery?: string;
    sourceLabel?: string;
    combinesWith?: { fieldKey: string; additionalFields?: string[]; label: string };
    additionalChoice?: { fieldKey: string; key: string; label: string };
  }[];
  characterSheet?: {
    /** Extend an existing field without duplicating its stored value or the rest of its section. */
    spendOptions?: Record<string, { label: string; cost: number }[]>;
    entryCategories?: Record<string, string[]>;
    /** Keep sheets that use this book out of rooms without it. Block removal while in use. */
    protect?: boolean;
    /** Group in the sheet editor for enabling this character's optional fields before they have values. */
    addToSheet?: string;
    /** Extra training options using the same base chance as an existing specialty. */
    specialties?: {
      step: string;
      group: string;
      like: string;
      ratings: Record<string, string[]>;
    };
    sections?: CharacterSheetSection[];
    lists?: CharacterListDefinition[];
    scope?: "room" | "character";
    /** Defaults for fields still present after the selected mechanics are applied. */
    defaultValues?: Record<string, string | number | boolean>;
    meterMarkerOverrides?: {
      fieldKey: string;
      whenChecked: string;
      at: number;
      label: string;
      reminder?: string;
    }[];
  };
  /** Additive room controls; isolated character mechanics need not grant these. */
  groupPage?: GroupPageDefinition;
  groupFieldOptions?: {
    key: string;
    options: { value: string; label: string; rulesQuery?: string }[];
    removeValues?: string[];
  }[];
}

export interface SystemBaseProfile {
  id: string;
  label: string;
  modules: string[];
  characterRequires?: string[];
  characterSignature?: string[];
  mechanics?: Record<string, string>;
  characterSheet?: CharacterSheetDefinition;
  groupPage?: GroupPageDefinition;
  dice?: DiceRules;
}

export interface SystemComposition {
  /** Offer this system's optional books in the room editor. */
  offerSupplements?: boolean;
  defaultBase: string;
  bases: SystemBaseProfile[];
  modules: SystemCompositionModule[];
  mechanicVariants?: SystemMechanicVariant[];
  modes?: SystemCompositionMode[];
}

export interface SystemCompositionMode {
  id: string;
  label: string;
  moduleId: string;
  default: string;
  choices: {
    id: string;
    label: string;
    characterResolutions?: Record<string, string>;
    characterLink?: { label: string; sharedFields: string[]; characterResolutions?: Record<string, string> };
  }[];
}

export interface SystemMechanicVariant {
  mechanic: string;
  variant: string;
  requires: string[];
  characterSheet?: {
    removeFields?: string[];
    removeSections?: string[];
    sections?: CharacterSheetSection[];
    fields?: { sectionId: string; field: import("./index.js").CharacterFieldDefinition }[];
    placements?: { sectionId: string; region: "stats" | "main" | "aside" }[];
  };
  groupPage?: GroupPageDefinition;
  groupPageChanges?: {
    removeSections?: string[];
    removeFields?: string[];
    sections?: import("./index.js").GroupSheetSection[];
    fields?: { sectionId: string; field: import("./index.js").GroupFieldDefinition }[];
  };
}

const ordered = (values: Iterable<string>) => [...new Set(values)].sort();

/** Refuse broken graphs at install time, including branches no room has chosen yet. */
export function validateSystemComposition(definition: SystemComposition, contentModuleIds?: readonly string[]) {
  const modules = new Map(definition.modules.map((module) => [module.id, module]));
  if (modules.size !== definition.modules.length) throw new Error("Composition module ids must be unique.");
  const bases = new Set(definition.bases.map((base) => base.id));
  if (bases.size !== definition.bases.length) throw new Error("Base profile ids must be unique.");
  if (!bases.has(definition.defaultBase)) throw new Error("The default base profile is not declared.");
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (id: string) => {
    const module = modules.get(id);
    if (!module) throw new Error(`Unknown required module: ${id}.`);
    if (visiting.has(id)) throw new Error(`Cyclic module dependency: ${id}.`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const requirement of module.requires) visit(requirement);
    visiting.delete(id);
    visited.add(id);
  };
  const optionIds = new Set<string>();
  for (const module of definition.modules) {
    visit(module.id);
    if (
      module.characterSheet?.addToSheet &&
      (module.characterSheet.scope !== "character" || module.kind !== "mechanic")
    )
      throw new Error(`Only character mechanics can offer optional sheet fields: ${module.id}.`);
    for (const other of module.conflictsWith ?? [])
      if (!modules.has(other)) throw new Error(`Unknown conflicting module: ${other}.`);
    if (contentModuleIds) {
      for (const content of module.contentModules) {
        if (!contentModuleIds.includes(content)) throw new Error(`Unknown content module: ${content}.`);
      }
    }
    for (const option of module.characterOptions ?? []) {
      if (optionIds.has(option.id)) throw new Error(`Duplicate character option: ${option.id}.`);
      optionIds.add(option.id);
      for (const requirement of option.requires)
        if (!modules.has(requirement)) throw new Error(`Unknown option dependency: ${requirement}.`);
    }
  }
  for (const base of definition.bases) {
    if (!base.modules.length) throw new Error(`Base ${base.id} has no modules.`);
    for (const id of base.modules) visit(id);
    for (const id of base.characterRequires ?? []) visit(id);
  }
  const variants = new Set<string>();
  for (const variant of definition.mechanicVariants ?? []) {
    const id = JSON.stringify([variant.mechanic, variant.variant]);
    if (variants.has(id)) throw new Error(`Duplicate mechanic variant: ${variant.mechanic}/${variant.variant}.`);
    variants.add(id);
    for (const id of variant.requires) visit(id);
  }
  const modeIds = new Set<string>();
  for (const mode of definition.modes ?? []) {
    if (modeIds.has(mode.id)) throw new Error(`Duplicate composition mode: ${mode.id}.`);
    modeIds.add(mode.id);
    visit(mode.moduleId);
    const choices = new Set(mode.choices.map((choice) => choice.id));
    if (choices.size !== mode.choices.length || !choices.has(mode.default))
      throw new Error(`Invalid choices for mode: ${mode.id}.`);
    for (const choice of mode.choices)
      for (const [key, value] of Object.entries({
        ...choice.characterResolutions,
        ...choice.characterLink?.characterResolutions
      }))
        if (!variants.has(JSON.stringify([key, value])))
          throw new Error(`Unknown default character mechanic: ${mode.id}/${key}/${value}.`);
    for (const choice of mode.choices)
      if (
        choice.characterLink &&
        (!choice.characterLink.sharedFields.length ||
          new Set(choice.characterLink.sharedFields).size !== choice.characterLink.sharedFields.length)
      )
        throw new Error(`Linked characters need unique shared fields: ${mode.id}/${choice.id}.`);
  }
}

function requiredModuleIds(byId: Map<string, SystemCompositionModule>, roots: string[]) {
  const selected = new Set<string>();
  const include = (id: string) => {
    const module = byId.get(id);
    if (!module) throw new Error(`Unknown module: ${id}.`);
    if (selected.has(id)) return;
    selected.add(id);
    for (const requirement of module.requires) include(requirement);
  };
  for (const id of roots) include(id);
  return selected;
}

/** Dependency closure is also used to show choices before a conflict is resolved. */
export function compositionSelection(definition: SystemComposition, input?: SystemConfiguration) {
  validateSystemComposition(definition);
  const configuration = input ?? { base: definition.defaultBase, modules: [], resolutions: {} };
  const base = definition.bases.find((candidate) => candidate.id === configuration.base);
  if (!base) throw new Error(`Unknown base profile: ${configuration.base}.`);
  const byId = new Map(definition.modules.map((module) => [module.id, module]));
  const selected = requiredModuleIds(byId, [...base.modules, ...configuration.modules]);
  return { base, byId, selected, modules: ordered(selected).map((id) => byId.get(id)!) };
}

/** The base and its dependencies are permanent. Only supplements outside it belong in the room editor. */
export function roomSupplementModules(definition: SystemComposition, base: string) {
  const fixed = compositionSelection(definition, { base, modules: [], resolutions: {} });
  const blocked = new Set(fixed.modules.flatMap((module) => module.conflictsWith ?? []));
  return definition.modules.filter((module) => {
    if (module.kind === "base" || module.kind === "mechanic" || fixed.selected.has(module.id)) return false;
    const required = requiredModuleIds(fixed.byId, [module.id]);
    for (const id of required) {
      const dependency = fixed.byId.get(id)!;
      if (blocked.has(id) || (dependency.kind === "base" && !fixed.base.modules.includes(id))) return false;
      if (dependency.conflictsWith?.some((other) => fixed.selected.has(other) || required.has(other))) return false;
    }
    return true;
  });
}

/** Resolve once for every reader: no selection-order precedence or implicit replacements. */
export function resolveSystemConfiguration(
  definition: SystemComposition,
  input?: SystemConfiguration,
  previous?: SystemConfiguration,
  allowModuleRemoval = false
) {
  const configuration = input ?? { base: definition.defaultBase, modules: [], resolutions: {} };
  const { base, byId, selected, modules } = compositionSelection(definition, configuration);
  const baseDependencies = requiredModuleIds(byId, base.modules);
  const crossovers = modules.filter((module) => module.kind === "crossover");
  if (crossovers.length > 1) throw new Error("Choose exactly one crossover mode; an existing mode cannot be replaced.");
  if (!crossovers.length && modules.filter((module) => module.kind === "flick").length > 1)
    throw new Error("Enable a crossover mode before selecting more than one Flick.");
  for (const module of modules) {
    if (module.kind === "mechanic" && module.characterSheet?.protect && configuration.modules.includes(module.id))
      throw new Error(`Select the supplement that provides ${module.label}.`);
    if (module.crossoverOnly && !crossovers.length && !baseDependencies.has(module.id))
      throw new Error(`${module.label} requires a crossover mode.`);
    if (module.kind === "base" && !base.modules.includes(module.id))
      throw new Error(`${module.label} is another base; add its supplemental module instead.`);
    for (const conflict of module.conflictsWith ?? [])
      if (selected.has(conflict)) throw new Error(`${module.label} conflicts with ${byId.get(conflict)!.label}.`);
  }
  const variants = new Map<string, Set<string>>();
  const characterMechanics = new Map<string, Set<string>>();
  for (const module of modules)
    for (const mechanic of module.mechanics ?? []) {
      const target = mechanic.scope === "room" ? variants : characterMechanics;
      const values = target.get(mechanic.id) ?? new Set<string>();
      values.add(mechanic.variant);
      target.set(mechanic.id, values);
    }
  const mechanics: Record<string, string> = {};
  for (const [id, choices] of variants) {
    const chosen = configuration.resolutions[id];
    if (chosen !== undefined && !choices.has(chosen)) throw new Error(`Invalid resolution for ${id}: ${chosen}.`);
    if (choices.size > 1 && chosen === undefined)
      throw new Error(`Resolve ${id} explicitly: ${ordered(choices).join(", ")}.`);
    mechanics[id] = chosen ?? [...choices][0];
  }
  for (const id of Object.keys(configuration.resolutions))
    if (!variants.has(id)) throw new Error(`Resolution names an unavailable mechanic: ${id}.`);
  const modes: Record<string, string> = {};
  const activeModes = (definition.modes ?? []).filter((mode) => selected.has(mode.moduleId));
  for (const mode of activeModes) {
    const choice = configuration.modes?.[mode.id] ?? mode.default;
    if (!mode.choices.some((entry) => entry.id === choice)) throw new Error(`Unknown choice for ${mode.label}.`);
    modes[mode.id] = choice;
  }
  for (const id of Object.keys(configuration.modes ?? {}))
    if (!activeModes.some((mode) => mode.id === id)) throw new Error(`Mode is not enabled: ${id}.`);
  const characterResolutions: Record<string, string> = {};
  for (const mode of activeModes) {
    const choice = mode.choices.find((choice) => choice.id === modes[mode.id])!;
    for (const [key, value] of Object.entries(choice.characterResolutions ?? {})) {
      if (characterResolutions[key] && characterResolutions[key] !== value)
        throw new Error(`Conflicting default character rules: ${key}.`);
      characterResolutions[key] = value;
    }
  }
  if (previous) {
    if (previous.base !== configuration.base) throw new Error("The room's base profile is locked.");
    const old = resolveSystemConfiguration(definition, previous);
    for (const id of old.moduleIds)
      if (!allowModuleRemoval && !selected.has(id))
        throw new Error(`Configuration is addition-only; cannot remove ${id}.`);
    for (const [id, value] of Object.entries(previous.resolutions))
      if ((!allowModuleRemoval || variants.get(id)?.has(value)) && configuration.resolutions[id] !== value)
        throw new Error(`The existing resolution for ${id} is locked.`);
    for (const [id, value] of Object.entries(old.configuration.modes ?? {}))
      if ((!allowModuleRemoval || modes[id] !== undefined) && modes[id] !== value)
        throw new Error(`The existing mode for ${id} is locked.`);
  }
  return {
    configuration: {
      base: base.id,
      modules: ordered(configuration.modules),
      resolutions: { ...configuration.resolutions },
      ...(Object.keys(modes).length ? { modes } : {})
    },
    base,
    moduleIds: ordered(selected),
    contentModuleIds: ordered(modules.flatMap((module) => module.contentModules)),
    mechanics,
    characterResolutions,
    characterMechanics: Object.fromEntries([...characterMechanics].map(([id, values]) => [id, ordered(values)])),
    characterOptions: modules
      .flatMap((module) =>
        (module.characterOptions ?? []).filter((option) => option.requires.every((id) => selected.has(id)))
      )
      .sort((a, b) => a.id.localeCompare(b.id)),
    modules,
    characterLinks: activeModes.flatMap((mode) => {
      const choice = mode.choices.find((choice) => choice.id === modes[mode.id])!;
      return choice.characterLink
        ? [{ modeId: mode.id, modeValue: choice.id, moduleId: mode.moduleId, ...choice.characterLink }]
        : [];
    }),
    cacheKey: JSON.stringify([
      base.id,
      ordered(selected),
      Object.entries(configuration.resolutions).sort(),
      Object.entries(modes).sort()
    ])
  };
}

export function missingCharacterModules(required: readonly string[], enabled: readonly string[]) {
  return ordered(required.filter((id) => !enabled.includes(id)));
}

/** Campaign imports may add required rules but cannot rewrite the destination world. */
export function mergeSystemConfigurations(
  definition: SystemComposition,
  current: SystemConfiguration,
  incoming: SystemConfiguration
) {
  const old = resolveSystemConfiguration(definition, current);
  const wanted = resolveSystemConfiguration(definition, incoming);
  const merged = resolveSystemConfiguration(
    definition,
    {
      base: wanted.base.id,
      modules: ordered([...old.configuration.modules, ...wanted.configuration.modules]),
      resolutions: { ...old.configuration.resolutions, ...wanted.configuration.resolutions },
      ...(old.configuration.modes || wanted.configuration.modes
        ? { modes: { ...old.configuration.modes, ...wanted.configuration.modes } }
        : {})
    },
    old.configuration
  );
  for (const [id, value] of Object.entries(wanted.mechanics))
    if (merged.mechanics[id] !== value)
      throw new Error(`The campaign requires ${id}: ${value}; the room uses ${merged.mechanics[id]}.`);
  return merged;
}

/** Fragment collisions are mistakes, never a last-writer-wins rule. */
export function composeCharacterSheet(
  base: CharacterSheetDefinition,
  modules: readonly SystemCompositionModule[]
): CharacterSheetDefinition {
  const sections = new Map(base.sections.map((section) => [section.id, section]));
  const lists = new Map(base.lists.map((list) => [list.key, list]));
  for (const module of [...modules].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const section of module.characterSheet?.sections ?? []) {
      if (sections.has(section.id) && JSON.stringify(sections.get(section.id)) !== JSON.stringify(section))
        throw new Error(`Conflicting sheet section: ${section.id}.`);
      sections.set(section.id, section);
    }
    for (const list of module.characterSheet?.lists ?? []) {
      if (lists.has(list.key) && JSON.stringify(lists.get(list.key)) !== JSON.stringify(list))
        throw new Error(`Conflicting sheet list: ${list.key}.`);
      lists.set(list.key, list);
    }
  }
  const keys = [...sections.values()].flatMap((section) => section.fields.map((field) => field.key));
  if (new Set([...keys, ...lists.keys()]).size !== keys.length + lists.size)
    throw new Error("Composed sheet fields and lists must have unique storage keys.");
  // A shared advancement action can cover skills supplied by several optional modules.
  for (const [id, section] of sections) {
    const rule = section.advancement;
    if (!rule) continue;
    const ratings = rule.ratings.filter((key) => keys.includes(key) && keys.includes(key + rule.markSuffix));
    if (ratings.length !== rule.ratings.length)
      sections.set(id, { ...section, advancement: ratings.length ? { ...rule, ratings } : undefined });
  }
  for (const module of modules) {
    const extra = module.characterSheet;
    if (!extra?.spendOptions && !extra?.entryCategories) continue;
    for (const [id, section] of sections) {
      const fields = section.fields.map((field) => {
        const costs =
          extra.spendOptions && Object.hasOwn(extra.spendOptions, field.key) && extra.spendOptions[field.key];
        if (costs) return { ...field, spendOptions: [...(field.spendOptions ?? []), ...costs] };
        const categories =
          extra.entryCategories && Object.hasOwn(extra.entryCategories, field.key) && extra.entryCategories[field.key];
        if (categories && field.entryMarking)
          return {
            ...field,
            entryMarking: { ...field.entryMarking, categories: [...field.entryMarking.categories, ...categories] }
          };
        return field;
      });
      sections.set(id, { ...section, fields });
    }
  }
  return { ...base, sections: [...sections.values()], lists: [...lists.values()] };
}
