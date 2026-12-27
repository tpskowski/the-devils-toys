type Approach = "swords" | "emotions";
const names = { swords: "Swords", emotions: "E•MO•TIONS" };

export function crewRollLabel(name: string, approach?: Approach) {
  return approach ? `${name} · Rolling ${names[approach]} · 1d6` : `${name} · 1d6`;
}

export function crewRollHelp(face: number, target: number, approach?: Approach) {
  if (face === target)
    return `Matched ${target} — Cut to the Feeling! Ask the GM a question for an honest answer. You may change your action, then succeed.`;
  const below = face < target;
  const comparison = `${below ? "Below" : "Above"} ${target}.`;
  const hit = below ? "swords" : "emotions";
  const success = "Succeeds with a cost, harm or complication.";
  const failure = "Misses and things get worse.";
  if (approach) return `${comparison} ${approach === hit ? success : failure}`;
  // Older sheets send a bare d6 without an approach.
  const miss = below ? "emotions" : "swords";
  return `${comparison} ${names[hit]} ${success.toLowerCase()} ${names[miss]} ${failure.toLowerCase()}`;
}
