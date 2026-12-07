import { createPortal } from "react-dom";
import { useRef, useState } from "react";
import {
  canMarkDccMiss,
  dccWeaponLabel,
  type DccCombatRules,
  weaponProfile,
  weaponType,
  combatAugur,
  dccSheetModifier,
  type CharacterItem,
  type ChatMessage,
  type DccAttackAction
} from "@devils-toys/shared";
import { DiceStepButtons, DieIcon } from "./DiceCountRow";
import { trainedWeapons } from "./dcc-weapon-training";
import { api } from "./api";

export function DccWeaponAttack({
  line,
  sheet,
  items,
  room,
  character,
  modifiers,
  combat,
  saveSheet,
  onThrow
}: {
  line: string;
  sheet: Record<string, unknown>;
  items: CharacterItem[];
  room: number;
  character: number;
  modifiers: number[];
  combat: DccCombatRules;
  saveSheet: () => Promise<boolean>;
  onThrow: (message: ChatMessage) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [mode, setMode] = useState<"melee" | "missile">("melee");
  const [closeRange, setCloseRange] = useState(false);
  const [targetAc, setTargetAc] = useState("");
  const [damage, setDamage] = useState("");
  const [sides, setSides] = useState(combat.baseDie);
  const [adjustment, setAdjustment] = useState("0");
  const name = line
    .trim()
    .toLowerCase()
    .replace(/^\d+\s+/, "")
    .split(/[,(×]/)[0]
    .trim();
  if (!name || name === "—" || combat.ammunition.includes(name)) return null;
  const attackDice = combat.dice;
  const canBackstab = combat.backstabClasses.includes(String(sheet.class));
  const profile = weaponProfile(
    line,
    sheet,
    items,
    trainedWeapons(sheet, combat.classWeapons[String(sheet.class)] ?? []),
    combat
  );
  const damageParts = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(damage.trim());
  const damageIndex = damageParts ? attackDice.indexOf(Number(damageParts[2])) : -1;
  const eligible = mode === "missile" && profile.closeStrength;
  const strengthDamage = eligible && closeRange ? (dccSheetModifier(sheet, "strength", modifiers) ?? 0) : 0;
  const luckyBonus =
    sheet.luckyWeapon && weaponType(line) === weaponType(String(sheet.luckyWeapon)) ? Number(sheet.fixedLuck) || 0 : 0;
  const augur = combatAugur(sheet, line, modifiers, combat);
  const bonus = (Number(sheet[mode + "Attack"]) || 0) + luckyBonus + augur.weapon;
  const signed = (n: number) => (n < 0 ? String(n) : "+" + n);
  const deed = sheet.deedDie ? " +" + String(sheet.deedDie).replace(/^\+/, "") : "";
  function rollLabel(extra = 0) {
    const modifier = bonus + Number(adjustment) + extra;
    return `d${sides}${deed}${modifier ? signed(modifier) : ""}`;
  }
  const dieIndex = attackDice.indexOf(sides);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const backstab = submitter instanceof HTMLButtonElement && submitter.value === "backstab";
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (!(await saveSheet())) {
        setError("Save the character sheet before rolling.");
        return;
      }
      const { message } = await api<{ message: ChatMessage }>(
        `/api/rooms/${room}/characters/${character}/weapon-attack`,
        {
          method: "POST",
          body: JSON.stringify({
            weapon: line.trim(),
            backstab,
            sides,
            mode,
            closeRange: eligible && closeRange,
            damage: (backstab && profile.backstab) || String(data.get("damage")).trim(),
            adjustment: Number(adjustment),
            ac: data.get("ac") ? Number(data.get("ac")) : undefined
          })
        }
      );
      dialog.current?.close();
      onThrow(message);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="secondary-button dcc-attack-trigger"
        aria-haspopup="dialog"
        aria-label={`Attack with ${line.split(" (")[0]} (d${profile.sides})`}
        onClick={() => {
          setError("");
          dialog.current?.querySelector("form")?.reset();
          setMode(profile.missile ? "missile" : "melee");
          setSides(profile.sides);
          setAdjustment("0");
          setCloseRange(false);
          setTargetAc("");
          setDamage(profile.damage ?? "");
          dialog.current?.showModal();
        }}
      >
        <DieIcon sides={profile.sides} /> d{profile.sides}
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          className="dcc-attack-dialog"
          aria-label={"Attack with " + dccWeaponLabel(line, canBackstab ? combat.backstabWeapons : undefined)}
        >
          <form onSubmit={submit}>
            <header>
              <h2>{line.trim().split(" (")[0]}</h2>
              <p>
                Attack bonus {signed(bonus)}
                {deed && " \u00b7 Deed " + deed.trim()}
              </p>
            </header>
            <fieldset className="dcc-mode">
              <legend>Attack type</legend>
              {(["melee", "missile"] as const).map((type) => (
                <label key={type}>
                  <input type="radio" name="mode" value={type} checked={mode === type} onChange={() => setMode(type)} />
                  <span>{type === "melee" ? "Melee" : "Missile"}</span>
                </label>
              ))}
            </fieldset>
            {eligible && (
              <label>
                <input type="checkbox" checked={closeRange} onChange={(e) => setCloseRange(e.target.checked)} /> Close
                range (apply Strength to damage)
              </label>
            )}
            <div>
              <strong>Action die</strong>
              <div className="dcc-step-row">
                <span>
                  <DieIcon sides={sides} /> d{sides}
                </span>
                <DiceStepButtons
                  value={dieIndex}
                  min={0}
                  max={attackDice.length - 1}
                  onChange={(i) => setSides(attackDice[i])}
                  decreaseLabel="Decrease action die"
                  increaseLabel="Increase action die"
                />
              </div>
            </div>
            {!profile.trained && <small>Untrained weapon · one step down the dice chain</small>}
            <div>
              <strong>Situational modifier</strong>
              <div className="dcc-step-row">
                <input
                  aria-label="Situational modifier"
                  type="number"
                  min="-100"
                  max="100"
                  step="1"
                  value={adjustment}
                  onChange={(e) => setAdjustment(e.target.value)}
                />
                <DiceStepButtons
                  value={Number(adjustment)}
                  min={-100}
                  max={100}
                  onChange={(n) => setAdjustment(String(n))}
                  decreaseLabel="Decrease modifier"
                  increaseLabel="Increase modifier"
                />
              </div>
            </div>
            <div>
              <strong>Target AC (optional)</strong>
              <span className="dcc-step-row">
                <input
                  aria-label="Target AC (optional)"
                  type="number"
                  name="ac"
                  min="-100"
                  max="100"
                  step="1"
                  value={targetAc}
                  onChange={(e) => setTargetAc(e.target.value)}
                />
                <DiceStepButtons
                  value={Number(targetAc)}
                  min={-100}
                  max={100}
                  onChange={(n) => setTargetAc(String(n))}
                  decreaseLabel="Decrease target AC"
                  increaseLabel="Increase target AC"
                />
              </span>
            </div>
            <div className="dcc-damage-field">
              <strong>Damage dice</strong>
              <div className="dcc-step-row">
                <input
                  aria-label="Damage dice"
                  name="damage"
                  required
                  value={damage}
                  onChange={(e) => setDamage(e.target.value)}
                  placeholder="1d6"
                />
                <DiceStepButtons
                  value={damageIndex}
                  min={0}
                  max={attackDice.length - 1}
                  disabled={!!damage.trim() && damageIndex < 0}
                  onChange={(i) =>
                    setDamage((damageParts?.[1] ?? "1") + "d" + attackDice[i] + (damageParts?.[3] ?? ""))
                  }
                  decreaseLabel="Decrease damage die"
                  increaseLabel="Increase damage die"
                />
              </div>
              <small>
                Sheet damage modifier {signed((Number(sheet[mode + "Damage"]) || 0) + strengthDamage + augur.weapon)}
                {deed && " + deed roll"}
              </small>
            </div>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                {busy ? "Rolling…" : "Roll " + rollLabel()}
              </button>
              {canBackstab && (
                <button type="submit" value="backstab" className="dcc-backstab-roll" disabled={busy}>
                  Backstab {rollLabel(Number(sheet.backstab) || 0)}
                </button>
              )}
            </footer>
          </form>
        </dialog>,
        document.body
      )}
    </>
  );
}

export function DccAttackActions({
  message,
  onRolled
}: {
  message: ChatMessage;
  onRolled: (message: ChatMessage) => void;
}) {
  const [busy, setBusy] = useState<DccAttackAction | "miss" | null>(null),
    [error, setError] = useState("");
  const combined = Boolean(message.dccAttack?.actions.critical && message.dccAttack.actions.damage);
  async function roll(action: DccAttackAction | "miss") {
    if (busy) return;
    setBusy(action);
    setError("");
    try {
      const result = await api<{ message: ChatMessage }>(
        `/api/rooms/${message.roomId}/dcc-attacks/${message.id}/${action}`,
        { method: "POST" }
      );
      onRolled(result.message);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="dcc-attack-actions">
      {(["damage", "critical", "fumble"] as const)
        .filter((key) => message.dccAttack?.actions[key] && !(combined && key === "damage"))
        .map((key) => (
          <button type="button" className="secondary-button" key={key} disabled={!!busy} onClick={() => void roll(key)}>
            {key === "critical" && message.body.endsWith("Critical threat")
              ? combined
                ? "Confirm hit & roll critical and damage"
                : "Confirm hit & roll critical"
              : key === "critical" && combined
                ? "Roll critical and damage"
                : "Roll " + key}
          </button>
        ))}
      {canMarkDccMiss(message.dccAttack, message.detail, message.body) && (
        <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void roll("miss")}>
          Miss
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
