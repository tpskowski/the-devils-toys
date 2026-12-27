import { findRuleExcerpt } from "./rules";

// Original installations predate the optional word lists in Character Sheet.
const originalLists = {
  first:
    "Atlas Dust Neon Velvet Prism Orbit Nova Chrome Violet Laser Honey Diamond Quartz Static Comet Ruby Disco Echo Midnight Cherry".split(
      " "
    ),
  second:
    "Frequency Catalyst Mirage Override Cipher Fever Signal Alibi Reverb Pulse Riot Dagger Ransom Vortex Tempo Phantom Cascade Relay Paradox Eclipse".split(
      " "
    )
};

export function heistNameLists(markdown: string) {
  const section = findRuleExcerpt(markdown, "Heist Name Tables");
  const rows = section
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .split("|")
        .slice(1, 3)
        .map((cell) => cell.trim())
    );
  if (!rows.length || rows.some(([a, b]) => !a || !b)) return originalLists;
  const first = [...new Set(rows.map(([word]) => word))];
  const second = [...new Set(rows.map(([, word]) => word))];
  return { first, second };
}

// This is a private suggestion for an editable text field. Sample the product
// of both lists uniformly, skipping just the current alias on a reroll.
export function suggestHeistName(
  { first, second }: ReturnType<typeof heistNameLists>,
  current: string,
  random = Math.random
) {
  const names = first.flatMap((a) => second.map((b) => a + " " + b));
  const options = names.filter((name) => name !== current.trim());
  return options[Math.floor(random() * options.length)] ?? names[0];
}
