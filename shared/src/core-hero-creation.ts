import { setSlotWeapon } from "./character-items.js";
import { hasCoreHeroFeat } from "./core-hero-feats.js";

export interface CoreStartingGear {
  label: string;
  choices: { label: string; rideSpeed?: number; nameRequired?: boolean; mag?: string }[];
}

interface CoreHeroOption {
  id: string;
  label: string;
  attributes: string[];
  skills: string[];
  feats: string[];
}

export interface CoreHeroCreation {
  attributes: { key: string; label: string }[];
  skills: { key: string; label: string }[];
  roles: (CoreHeroOption & { gear: CoreStartingGear[] })[];
  tropes: CoreHeroOption[];
  feats: { catalogueId: string; title: string }[];
  youngFeat: string;
}

export interface CoreHeroChoices {
  role: string;
  trope: string;
  tropeAttribute: string;
  age: "Young" | "Adult" | "Old";
  job: string;
  catchphrase: string;
  flaw: string;
  freeSkills: string[];
  roleFeats: string[];
  tropeFeat: string;
  oldFeat?: string;
  experience?: string;
  gear: { choice: number; name?: string }[];
}

export function coreStartingScores(
  definition: CoreHeroCreation,
  roleId: string,
  tropeId: string,
  tropeAttribute: string
) {
  const role = definition.roles.find(({ id }) => id === roleId);
  const trope = definition.tropes.find(({ id }) => id === tropeId);
  if (!role || !trope) return;
  const roleAttribute = role.attributes[0];
  const attributes = Object.fromEntries(
    definition.attributes.map(({ key }) => [key, 2 + Number(key === roleAttribute || key === tropeAttribute)])
  );
  const skills = Object.fromEntries(
    definition.skills.map(({ key }) => [
      key,
      1 + Number(role.skills.includes(key)) + Number(trope.skills.includes(key))
    ])
  );
  return { role, trope, roleAttribute, attributes, skills };
}

export function coreStartingSheet(
  definition: CoreHeroCreation,
  choices: CoreHeroChoices,
  reloadableSlots?: (inventory: string[]) => ReadonlySet<number>
) {
  const starting = coreStartingScores(definition, choices.role, choices.trope, choices.tropeAttribute);
  if (!starting) throw new Error("Choose a Core Role and Trope.");
  const { role, trope, roleAttribute, attributes, skills } = starting;
  if (!trope.attributes.includes(choices.tropeAttribute) || choices.tropeAttribute === roleAttribute)
    throw new Error("Choose a Trope Attribute that is different from the Role’s Attribute.");
  if (choices.freeSkills.length !== 2) throw new Error("Allocate both free Skill points.");
  for (const key of choices.freeSkills) {
    if (!Object.hasOwn(skills, key) || skills[key] >= 3)
      throw new Error("Free Skill points cannot raise a Skill above 3.");
    skills[key]++;
  }
  const young = choices.age === "Young";
  const old = choices.age === "Old";
  if (choices.roleFeats.length !== (young ? 1 : 2) || choices.roleFeats.some((id) => !role.feats.includes(id)))
    throw new Error("Choose the Role Feats allowed for this age.");
  if (!trope.feats.includes(choices.tropeFeat)) throw new Error("Choose a Feat from the Trope.");
  if (old && (!choices.oldFeat || ![...role.feats, ...trope.feats].includes(choices.oldFeat)))
    throw new Error("Choose one extra Role or Trope Feat for the Old Hero.");
  if (!old && (choices.oldFeat || choices.experience))
    throw new Error("Only an Old Hero can choose an extra Feat or starting Experience.");
  const ids = [
    ...choices.roleFeats,
    choices.tropeFeat,
    ...(young ? [definition.youngFeat] : old ? [choices.oldFeat!] : [])
  ];
  if (new Set(ids).size !== ids.length) throw new Error("Choose distinct starting Feats.");
  const feats = ids.map((id) => {
    const feat = definition.feats.find(({ catalogueId }) => catalogueId === id);
    if (!feat) throw new Error("A starting Feat is missing from the system.");
    return feat;
  });
  if (choices.gear.length !== role.gear.length) throw new Error("Choose all of the Role’s starting gear.");
  const inventory: string[] = [];
  const magazineGrants: { name: string; slot?: number }[] = [];
  const ride: Record<string, unknown> = {};
  for (const [index, selection] of choices.gear.entries()) {
    const item = role.gear[index].choices[selection.choice];
    if (!item || (item.nameRequired && !selection.name?.trim()))
      throw new Error(`Complete the gear choice for ${role.gear[index].label}.`);
    const name = item.nameRequired ? selection.name!.trim() : item.label;
    const carried = item.rideSpeed === undefined;
    if (item.mag) magazineGrants.push({ name: item.mag, slot: carried ? inventory.length : undefined });
    if (carried) inventory.push(name);
    else {
      ride["ride.name"] = name;
      ride["ride.speed"] = item.rideSpeed;
    }
  }
  let inventoryWeapons: ReturnType<typeof setSlotWeapon> | undefined;
  const mags: string[] = [];
  const weaponSlots = magazineGrants.length ? reloadableSlots?.(inventory) : undefined;
  for (const { name, slot } of magazineGrants) {
    if (slot === undefined || !weaponSlots?.has(slot)) {
      mags.push(`1 Mag (${name})`);
      continue;
    }
    inventoryWeapons = setSlotWeapon({ inventoryWeapons }, "inventory", slot, {
      coreAmmo: { loaded: true, reserve: 1 }
    });
  }
  return {
    ...attributes,
    ...skills,
    ...ride,
    role: role.id,
    trope: trope.id,
    age: choices.age,
    job: choices.job,
    catchphrase: choices.catchphrase,
    flaw: choices.flaw,
    feats,
    inventory,
    ...(inventoryWeapons ? { inventoryWeapons } : {}),
    ...(mags.length ? { mags: mags.join("\n") } : {}),
    adrenaline: young ? 2 : 1,
    spotlight: 1,
    cash: hasCoreHeroFeat({ feats }, "cash-flow") ? 3 : 1,
    lethalBullets: old ? 2 : 1,
    ...(old && choices.experience ? { experiences: [{ title: choices.experience }] } : {})
  };
}
