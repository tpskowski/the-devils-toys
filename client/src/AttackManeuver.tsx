import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { type ManeuverDialog } from "@devils-toys/shared";
import { BookOpen, Check } from "lucide-react";
import { useAdvancement } from "./PlayRules";
import { type ManeuverOption, type ManeuverRecord, type ManeuverRules } from "@devils-toys/shared";
import { ManeuverMark } from "./ManeuverMark";
import "./AttackManeuver.css";

function LegacyChoice({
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
    <section className="legacy-maneuver" aria-label={rules.title}>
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

export function dialogStyle(panel: ManeuverDialog) {
  const { width, columns, buttonHeight, iconSize, colors } = panel;
  return {
    "--move-width": width + "px",
    "--move-columns": columns,
    "--move-height": buttonHeight + "px",
    "--move-icon": iconSize + "px",
    ...Object.fromEntries(Object.entries(colors).map(([key, color]) => ["--move-" + key, color]))
  } as CSSProperties;
}

function previewRows(option: ManeuverOption, minimum: number, die: string, previews?: string[]) {
  const match = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(die);
  const count = Number(match?.[1] || 1);
  const modifier = Number(match?.[3] || 0);
  const low = match ? count + modifier : minimum;
  const high = match ? count * Number(match[2]) + modifier : Infinity;
  return option.effects.flatMap((effect, index) => {
    const roll = minimum + index;
    const last = index === option.effects.length - 1;
    if (roll > high || (!last && roll < low)) return [];
    const preview = previews?.[index];
    return [{ roll: String(roll) + (last && high > roll ? "+" : ""), preview, effect }];
  });
}

export function ManeuverChoice({
  rules,
  options,
  name,
  die,
  mode = "new",
  description,
  describe,
  choose
}: {
  rules: ManeuverRules;
  options: ManeuverOption[];
  name: string;
  die: string;
  description: string;
  describe: (text: string) => void;
  mode?: "new" | "reuse" | "automatic";
  choose: (name: string) => void;
}) {
  const selected = options.find((option) => option.name === name);
  const panel = rules.dialog;
  const selectedButton = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The preview can shrink the picker after a selection.
    selectedButton.current?.scrollIntoView({ block: "nearest" });
    if (preview.current) preview.current.scrollTop = 0;
  }, [name, die]);
  if (!panel) return <LegacyChoice {...{ rules, options, name, description, describe, choose }} />;
  const choice = panel.choices.find((c) => c.value === name);
  const fill = (text: string) => text.replaceAll("{die}", die).replaceAll("{minimum}", String(rules.minimum));
  const rows = selected ? previewRows(selected, rules.minimum, die, choice?.previews) : [];
  const compact = rows.every((row) => row.preview);
  const effects = rows.map(({ roll, preview, effect }) => (
    <p key={roll}>
      <b>{roll}</b> {compact ? preview : effect}
    </p>
  ));
  const label = rules.label.toLowerCase();
  return (
    <section className="attack-maneuver-choice" aria-label={rules.title}>
      <div className="maneuver-picker">
        <div className="maneuver-heading">
          <h2>{panel.title}</h2>
          <details>
            <summary>
              <BookOpen size={17} aria-hidden /> {panel.helpLabel}
            </summary>
            {rules.help.map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </details>
        </div>
        <p className="maneuver-rule">{fill(panel.instructions[mode])}</p>
        <div className="maneuver-options" role="group" aria-label={panel.groupLabel}>
          {panel.choices.map(({ value, label, wide, hint, roundHint, icon }) => {
            const caption = mode === "new" ? hint : (roundHint ?? hint);
            return (
              <button
                key={value}
                ref={value === name ? selectedButton : undefined}
                data-wide={wide}
                type="button"
                autoFocus={value === name}
                aria-pressed={value === name}
                onClick={() => choose(value)}
              >
                {icon && <ManeuverMark paths={icon} />}
                <span>{label}</span>
                {caption && <small>{fill(caption)}</small>}
                {value === name && <Check className="maneuver-check" size={15} aria-hidden strokeWidth={3} />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="maneuver-effects" ref={preview} aria-live="polite" aria-atomic="true">
        {choice?.detail && (
          <p>
            <b>{rules.minimum}+</b>
            {fill(choice.detail)}
          </p>
        )}
        {selected && !rows.length && <p>{fill(panel.unreachable)}</p>}
        {compact ? (
          effects
        ) : (
          <details key={name}>
            <summary>Effects by {label} roll</summary>
            {effects}
          </details>
        )}
      </div>
      {choice?.input && (
        <label>
          {choice.input.label}
          <textarea
            rows={2}
            maxLength={300}
            required={choice.input.required}
            value={description}
            onChange={(e) => describe(e.target.value)}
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
