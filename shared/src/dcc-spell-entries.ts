export const spellKey = (name: string) => name.trim().toLowerCase().replace(/[’‘]/g, "'");

// Earlier packages named the two books only in the rulebook headings.
// Match the arcane catalogue to its book rather than assuming particular class names.
export function inferSpellBooks(markdown: string, catalogue: string[][] = []) {
  const headings = [
    ...new Set(
      [...markdown.matchAll(/^####[ \t]+LEVEL \d+ ([^\r\n]+?) SPELLS[ \t\r]*$/gim)].map((m) => m[1].toLowerCase())
    )
  ];
  if (headings.length !== 2) return { divine: "divine", arcane: "arcane" };
  const known = new Set(catalogue.flat().map(spellKey));
  const matches = headings.map((h) => [...dccSpellEntries(markdown, h).keys()].filter((k) => known.has(k)).length);
  const arcane = matches[0] > matches[1] ? 0 : 1;
  return { divine: headings[1 - arcane], arcane: headings[arcane] };
}

export function dccSpellEntries(markdown: string, tradition: string, level?: number) {
  const sections = markdown
    .replace(/^([^#|*\s][^\r\n]*)(?=\r?\n(?:[ \t]*\r?\n)*Level:\s*\d+\s+Range:)/gim, "#### $1")
    .split(/^####[ \t]+LEVEL (\d+) ([^\r\n]+?) SPELLS[ \t\r]*$/im);
  let section = "";
  for (let i = 1; i < sections.length; i += 3) {
    if (sections[i + 1].toLowerCase() === tradition.toLowerCase() && (!level || Number(sections[i]) === level)) {
      section += sections[i + 2].split(/^#{1,3} (?!Magic · page )/m)[0];
    }
  }
  const entries = new Map<string, { name: string; overview: string; effects: string }>();
  for (const block of section.split(/^#### /m).slice(1)) {
    const end = block.indexOf("\n");
    if (end < 0) continue;
    const name = block.slice(0, end).trim();
    // Printed page breaks can fall inside a spell's results.
    // Older installed books split wrapped spell headers across unrelated table cells.
    const body = block
      .slice(end)
      .replace(/^\|[ \t]*Level:[^\r\n|]+\|[ \t]*Range:[^\r\n]+\r?\n\|[ |:-]+\r?\n\|[^\r\n]+/im, (table) => {
        const [header, , continuation] = table.split(/\r?\n/);
        return [header, continuation]
          .flatMap((row) =>
            row
              .split("|")
              .map((cell) => cell.trim())
              .filter(Boolean)
          )
          .join(" ");
      })
      .replace(/^### Magic · page \d+\s*$|^.+ \(continued\)\s*$/gim, "")
      .trim();
    const split = body.search(/^\*\*Manifestation\*\*/m);
    entries.set(spellKey(name), {
      name,
      overview: split < 0 ? body : body.slice(0, split).trim(),
      effects: split < 0 ? "" : body.slice(split)
    });
  }
  return entries;
}

export function arcaneFumbleEffect(row: string, score: number) {
  const choices = [...row.matchAll(/\((\d+)(?:[-–](\d+)|( or less)|(\+))?\)\s*/g)];
  const i = choices.findIndex(
    ([, low, high, below, above]) => (below || score >= Number(low)) && (above || score <= Number(high ?? low))
  );
  if (i < 0) return;
  const start = choices[i];
  return row
    .slice(start.index! + start[0].length, choices[i + 1]?.index)
    .trim()
    .replace(/[.,;]+$/, "");
}
