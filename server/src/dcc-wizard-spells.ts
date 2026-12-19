import { spellKey, type DccAdvancement, type DccStudyCheck, type DccWizardSelection } from "@devils-toys/shared";

export function wizardSelection(
  rules: DccAdvancement,
  promotion: boolean,
  capacity: number,
  maximum: number,
  known: string[],
  modifier: number,
  picks: string[] | undefined,
  checks: DccStudyCheck[],
  roll: (sides: number) => number,
  learn: (name: string, rank: number) => void,
  freePatronPair: boolean,
  pickStarting?: (index: number, options: string[]) => string
): DccWizardSelection {
  const [bond, invoke] = rules.creation.pairedSpells;
  const dependent = rules.creation.dependentSpell;
  const slot = (name: string) => (spellKey(name) === spellKey(invoke) ? spellKey(bond) : spellKey(name));
  const occupied = new Set(known.filter(Boolean).map(slot));
  const patronSlots = Number(freePatronPair && occupied.has(slot(bond)));
  let remaining = Math.max(0, capacity - occupied.size + patronSlots);
  const openAtStart = remaining;
  const starting: string[] = [];
  const options = rules.arcaneSpells
    .slice(0, maximum)
    .map((group, i) =>
      group
        .map((name) => (name === dependent && i > 0 ? name + " (level " + (i + 1) + ")" : name))
        .filter((name) => name !== invoke && !occupied.has(slot(name)))
    );
  const hasBond = () => occupied.has(slot(bond));
  const allowed = (name: string) => !occupied.has(slot(name)) && (!name.startsWith(dependent) || hasBond());
  function grant(name: string, rank: number) {
    learn(name, rank);
    if (name === bond || name === invoke) {
      learn(bond, 1);
      learn(invoke, 1);
    }
    occupied.add(slot(name));
    remaining--;
  }
  if (promotion) {
    // Both patron results appear on Table 5-8, so keep both tickets in the draw.
    const drawn = new Set(occupied);
    while (starting.length < remaining) {
      const pool = (maximum ? rules.arcaneSpells[0] : []).filter(
        (name) => !drawn.has(slot(name)) && (name !== dependent || drawn.has(slot(bond)))
      );
      if (!pool.length) break;
      const result =
        pickStarting?.(
          starting.length,
          pool.map((n) => (n === invoke ? bond : n))
        ) ?? pool[roll(pool.length) - 1];
      starting.push(result === invoke ? bond : result);
      drawn.add(slot(result));
    }
    const chosen = picks ?? starting;
    if (
      chosen.length !== starting.length ||
      new Set(chosen).size !== chosen.length ||
      chosen.some((n) => !options[0]?.includes(n)) ||
      chosen.filter((n) => !starting.includes(n)).length >
        Math.floor(starting.length / (rules.play?.spells.swapDivisor ?? 2))
    )
      throw new Error("Respect the allowed number of replacements and fill each starting spell slot.");
    if (chosen.includes(dependent) && !hasBond() && !chosen.includes(bond))
      throw new Error(dependent + " requires " + bond + ".");
    chosen.forEach((name) => grant(name, 1));
    return { starting, remaining, options, candidates: [], checks, modifier };
  }
  for (const check of checks) {
    if (
      check.die + check.modifier < (rules.play?.spells.studyBase ?? 10) + check.rank ||
      occupied.has(slot(check.name))
    )
      continue;
    if (!remaining || !options[check.rank - 1]?.includes(check.name) || !allowed(check.name))
      throw new Error(
        "The saved study results exceed this sheet’s available spells. Review its level and Intelligence."
      );
    grant(check.name, check.rank);
  }
  const available = options.map((group, i) =>
    group.filter((n) => allowed(n) && !checks.some((c) => c.name === n && c.rank === i + 1))
  );
  // Draw from the original pool so a failed check does not refill the shortlist.
  const candidates = options.map((group, i) => {
    const pool = [...group].filter((n) => !n.startsWith(dependent) || hasBond());
    const count = Math.min(pool.length, 3 * openAtStart);
    const result: string[] = [];
    for (let j = 0; j < count; j++) result.push(pool.splice(roll(pool.length) - 1, 1)[0]);
    return result.filter((n) => available[i].includes(n));
  });
  return { starting, remaining, options: available, candidates, checks, modifier };
}
