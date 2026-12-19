import { InlineMarkdown } from "./InlineMarkdown";

export function RollDetail({ detail, dccAttack = false }: { detail: string; dccAttack?: boolean }) {
  // Older chat records have no follow-up metadata. Both formats carry the table in the detail.
  const table = dccAttack && /^([^\n]*?) · (Crit Table [^·\n]+|Fumbles) · ([\s\S]+)$/.exec(detail);
  if (table) {
    const [, dice, heading, result] = table;
    const damageAt = result.lastIndexOf("\nWeapon damage: ");
    return (
      <span className="dcc-table-result">
        <span>{dice}</span>
        <strong>{heading}</strong>
        <InlineMarkdown>{damageAt < 0 ? result : result.slice(0, damageAt)}</InlineMarkdown>
        {damageAt >= 0 && <span>{result.slice(damageAt + 1)}</span>}
      </span>
    );
  }

  const [math, ...lines] = detail.split("\n");
  const roll =
    /^(\d*d\d+) \((\d+)\), spell check (-?\d+)(?:, (personality|intelligence) (-?\d+))?(?:, lucky spell (-?\d+))?(?:, spellburn (\d+))?, adjustment (-?\d+)(?:, critical \+(\d+))?$/.exec(
      math
    );
  const band = /^(\d+(?:[-–—]\d+|\+)?): (.*)$/.exec(lines[0] ?? "");
  if (!roll || !band) return <InlineMarkdown>{detail}</InlineMarkdown>;

  const [, sides, natural, bonus, ability, abilityModifier, lucky, burn, adjustment, critical] = roll;
  const terms = [natural];
  function add(value: number, label: string) {
    terms.push(`${value < 0 ? "−" : "+"} ${Math.abs(value)} (${label})`);
  }
  add(Number(bonus) - Number(abilityModifier ?? 0), "casting bonus");
  if (ability) add(Number(abilityModifier), ability);
  if (Number(lucky)) add(Number(lucky), "lucky spell");
  if (Number(burn)) add(Number(burn), "spellburn");
  if (Number(adjustment)) add(Number(adjustment), "adjustment");
  if (critical) add(Number(critical), "critical");
  const total =
    Number(natural) +
    Number(bonus) +
    Number(lucky ?? 0) +
    Number(burn ?? 0) +
    Number(adjustment) +
    Number(critical ?? 0);

  return (
    <span className="cleric-roll-detail">
      <span>
        <strong>Spell check</strong> · {sides}
      </span>
      <span>
        {terms.join(" ")} = <strong>{total}</strong>
      </span>
      <strong className="cleric-roll-band">Spell effect · {band[1]}</strong>
      {[band[2], ...lines.slice(1)].filter(Boolean).map((line, index) => (
        <span key={index}>
          <InlineMarkdown>{line}</InlineMarkdown>
        </span>
      ))}
    </span>
  );
}
