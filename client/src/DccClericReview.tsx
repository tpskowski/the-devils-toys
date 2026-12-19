import type { PlayRules } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
export type PowerEntry = PlayRules["powers"][number];
export function powerText(markdown: string, power: PowerEntry) {
  const lines = markdown.split(/\r?\n/);
  const matches = (s: string, prefix: string) => s.toLowerCase().startsWith(prefix.toLowerCase());
  const start = lines.findIndex((line) => matches(line, power.start));
  if (start < 0) return;
  const end = lines.findIndex((line, i) => i > start && power.end.some((prefix) => matches(line, prefix)));
  return lines
    .slice(start, end < 0 ? undefined : end)
    .join("\n")
    .slice(power.start.length)
    .trim();
}
export function DccClericReview({ weapons }: { weapons: string }) {
  const powers = useAdvancement()?.play?.powers ?? [];
  return (
    <>
      {powers.map(({ name }) => (
        <li key={name}>{name}</li>
      ))}
      <li>Weapons training: {weapons}</li>
    </>
  );
}
