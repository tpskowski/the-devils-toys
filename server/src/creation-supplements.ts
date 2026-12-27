import type { CharacterCreationDefinition, CharacterEntryOption, SystemCompositionModule } from "@devils-toys/shared";

/** Resolve once from the installed definition, never by mutating a cached step.
 * The picker, submitted choices and the final draft review all use this view. */
export function supplementCreation(
  base: CharacterCreationDefinition | undefined,
  modules: readonly SystemCompositionModule[],
  catalogues: Record<string, CharacterEntryOption[]>
) {
  if (!base) return;
  const extensions = modules.filter((book) => book.characterSheet?.specialties);
  const choices = Object.entries(catalogues).flatMap(([field, options]) =>
    options.filter((option) => option.startingChoice).map((option) => ({ field, option }))
  );
  if (!extensions.length && !choices.length) return base;
  const steps = [...base.steps];
  const byId = new Map(modules.map((module) => [module.id, module]));
  for (const book of extensions) {
    const { step, group, like, ratings } = book.characterSheet!.specialties!;
    const index = steps.findIndex((item) => item.id === step);
    const training = steps[index];
    if (training?.kind !== "derive" || !training.selection) throw new Error(`Invalid training step in ${book.id}.`);
    const selection = training.selection;
    const original = selection.groups[group];
    const template = training.derive.find((item) => item.key === like);
    if (!template || !original?.specialties || !Object.hasOwn(original.specialties, like))
      throw new Error(`Unknown specialty template in ${book.id}.`);
    const keys = Object.keys(ratings);
    const providers = new Set<SystemCompositionModule>();
    function include(module: SystemCompositionModule) {
      if (providers.has(module)) return;
      providers.add(module);
      for (const id of module.requires) {
        const dependency = byId.get(id);
        if (dependency) include(dependency);
      }
    }
    include(book);
    const fields = [...providers].flatMap(
      (module) => module.characterSheet?.sections?.flatMap((section) => section.fields) ?? []
    );
    for (const key of keys) {
      if (
        training.derive.some((item) => item.key === key) ||
        !fields.some((field) => field.key === key && field.kind === "number") ||
        ratings[key].some((field) => !training.derive.some((item) => item.key === field))
      )
        throw new Error(`Invalid supplemental specialty ${key} in ${book.id}.`);
    }
    steps[index] = {
      ...training,
      derive: [...training.derive, ...keys.map((key) => ({ ...template, key }))],
      selection: {
        ...selection,
        groups: { ...selection.groups, [group]: { ...original, specialties: { ...original.specialties, ...ratings } } }
      }
    };
    // A specialty with no unique choices can still select common entries.
    for (const [i, item] of steps.entries()) {
      if (item.kind !== "grant" || !item.entryChoices) continue;
      const rule = item.entryChoices;
      if (rule.ratingStep === step && Object.hasOwn(rule.byRating, like))
        steps[i] = {
          ...item,
          entryChoices: { ...rule, byRating: { ...rule.byRating, ...Object.fromEntries(keys.map((key) => [key, []])) } }
        };
    }
  }
  for (const { field, option } of choices) {
    const { step, rating } = option.startingChoice!;
    const index = steps.findIndex((item) => item.id === step);
    const grant = steps[index];
    if (grant?.kind !== "grant" || !grant.entryChoices || grant.entryInto?.field !== field)
      throw new Error(`Invalid starting grant for ${option.id}.`);
    const rule = grant.entryChoices;
    if (
      (rating && !Object.hasOwn(rule.byRating, rating)) ||
      option.text.split(/\r?\n/, 1)[0] !== rule.entryText ||
      rule.catalogue?.some((item) => item.title === option.title)
    )
      throw new Error(`Invalid starting choice ${option.id}.`);
    const add = (titles: readonly string[]) => [...new Set([...titles, option.title])];
    steps[index] = {
      ...grant,
      entryChoices: {
        ...rule,
        ...(rating
          ? { byRating: { ...rule.byRating, [rating]: add(rule.byRating[rating]) } }
          : { common: add(rule.common) }),
        catalogue: [...(rule.catalogue ?? []), { title: option.title, text: option.text, catalogueId: option.id }]
      }
    };
  }
  return { ...base, steps };
}
