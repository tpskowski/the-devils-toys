import { useAdvancement } from "./PlayRules";
import { type ManeuverOption, type ManeuverRecord, type ManeuverRules } from "@devils-toys/shared";
import "./AttackManeuver.css";

export function ManeuverChoice({
  rules,
  options,
  name,
  description,
  choose,
  describe
}: {
  rules: ManeuverRules;
  options: ManeuverOption[];
  name: string;
  description: string;
  choose: (name: string) => void;
  describe: (text: string) => void;
}) {
  const selected = options.find((option) => option.name === name);
  return (
    <section className="attack-maneuver-choice" aria-label={rules.title}>
      <h2>{rules.title}</h2>
      {rules.help.map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
      <label>
        {rules.label} type
        <select autoFocus value={name} onChange={(e) => choose(e.target.value)}>
          <option value="">No {rules.label}</option>
          {options.map((option) => (
            <option key={option.name}>{option.name}</option>
          ))}
          <option>Custom</option>
        </select>
      </label>
      {selected && (
        <details>
          <summary>Effects by {rules.label.toLowerCase()} roll</summary>
          {selected.effects.map((effect, index) => (
            <p key={index}>
              <b>
                {index + rules.minimum}
                {index === selected.effects.length - 1 && "+"}
              </b>{" "}
              {effect}
            </p>
          ))}
        </details>
      )}
      {name && (
        <label>
          {name === "Custom" ? "Describe your " + rules.label : "Describe your maneuver (optional)"}
          <textarea
            rows={2}
            maxLength={300}
            required={name === "Custom"}
            value={description}
            onChange={(e) => describe(e.target.value)}
            placeholder="I knock the goblin off balance."
          />
        </label>
      )}
    </section>
  );
}

export function ManeuverResult({
  maneuver,
  outcome,
  pendingDamage,
  total
}: {
  maneuver: ManeuverRecord;
  outcome?: string;
  pendingDamage: boolean;
  total: number;
}) {
  const rules = useAdvancement()?.combat?.maneuver;
  const minimum = maneuver.minimum ?? rules?.minimum;
  const label = maneuver.label ?? rules?.label ?? "Maneuver";
  const missed = outcome === "Miss" || outcome === "Fumble";
  const low = minimum !== undefined && total < minimum;
  const pending = pendingDamage && outcome !== "Hit" && outcome !== "Critical hit";
  const status = missed
    ? "Failed · attack missed"
    : minimum === undefined
      ? "Check rules"
      : low
        ? "Failed · " + label.toLowerCase() + " below " + minimum
        : pending
          ? "On a hit"
          : "Success";
  return (
    <section className="attack-maneuver-result" aria-label={label}>
      <strong>
        {maneuver.name === "Custom" ? "Custom " + label : maneuver.name} · {status}
      </strong>
      {maneuver.description && <span>{maneuver.description}</span>}
      {!missed && !low && maneuver.effect && (
        <>
          <span>{maneuver.effect}</span>
          {maneuver.context?.length && (
            <details>
              <summary>Referenced effects</summary>
              {maneuver.context.map((text, index) => (
                <p key={index}>{text}</p>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}
