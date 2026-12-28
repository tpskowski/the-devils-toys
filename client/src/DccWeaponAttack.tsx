import { createPortal } from "react-dom";
import { ArrowLeft, Dices } from "lucide-react";
import { useRef, useState } from "react";
import {
  attackBonusRules,
  maneuverInput,
  canMarkDccMiss,
  dccWeaponLabel,
  type DccCombatRules,
  weaponProfile,
  attackHandDice,
  pairedAttackRule,
  lightweightWeapon,
  hasEquippedShield,
  offhandWeapons,
  offhandGear,
  gearLabel,
  type GearItem,
  type GearWeapon,
  weaponType,
  combatAugur,
  dccSheetModifier,
  shieldConflict,
  type CharacterItem,
  type ChatMessage,
  type DccAttackAction
} from "@devils-toys/shared";
import { DiceStepButtons, DieIcon } from "./DiceCountRow";
import { trainedWeapons } from "./dcc-weapon-training";
import { dialogStyle, ManeuverChoice } from "./AttackManeuver";
import { api } from "./api";

const signed = (n: number) => (n < 0 ? String(n) : "+" + n);

export function DccWeaponAttack({
  line,
  item,
  grantedRule,
  inventory,
  sheet,
  items,
  room,
  character,
  modifiers,
  combat,
  deedDie,
  dccRound,
  saveSheet,
  onThrow
}: {
  item?: GearWeapon;
  grantedRule?: NonNullable<DccCombatRules["equipmentAttacks"]>[string];
  inventory?: GearItem[];
  line: string;
  sheet: Record<string, unknown>;
  items: CharacterItem[];
  room: number;
  character: number;
  modifiers: number[];
  combat: DccCombatRules;
  deedDie: string;
  dccRound?: number;
  saveSheet: () => Promise<boolean>;
  onThrow: (messages: ChatMessage[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [mode, setMode] = useState<"melee" | "missile">("melee");
  const [offhand, setOffhand] = useState("");
  const [offDamage, setOffDamage] = useState("");
  const { reuse, options: deeds, rules: maneuverRules } = attackBonusRules(combat, sheet.class, deedDie);
  const automatic = reuse && dccRound !== undefined;
  const [declaring, setDeclaring] = useState(false);
  const [maneuver, setManeuver] = useState("");
  const [description, setDescription] = useState("");
  const panel = declaring ? maneuverRules?.dialog : undefined;
  const input = maneuverInput(maneuverRules, maneuver);
  const [sameRound, setSameRound] = useState(false);
  const [closeRange, setCloseRange] = useState(false);
  const [targetAc, setTargetAc] = useState("");
  const [damage, setDamage] = useState("");
  const [manualSteps, setManualSteps] = useState(0);
  const [adjustment, setAdjustment] = useState("0");
  function isWeapon(value: string) {
    const name = value
      .trim()
      .toLowerCase()
      .replace(/^\d+\s+/, "")
      .split(/[,(×]/)[0]
      .trim();
    return !!name && name !== "—" && !combat.ammunition.includes(name);
  }
  if (!item && !isWeapon(line)) return null;
  const shield = !!item && !!inventory && shieldConflict(inventory, item);
  const attackDice = combat.dice;
  const canBackstab = !grantedRule && combat.backstabClasses.includes(String(sheet.class));
  const training = trainedWeapons(sheet, combat.classWeapons[String(sheet.class)] ?? []);
  const profile = weaponProfile(line, sheet, items, training, combat, item);
  if (grantedRule) profile.sides = grantedRule.sides;
  const pairRule = grantedRule ? undefined : pairedAttackRule(combat, sheet);
  const shieldWorn = inventory && hasEquippedShield(inventory);
  const candidates: { id: string; label: string; gear?: GearWeapon }[] = !pairRule
    ? []
    : item && inventory
      ? offhandGear(inventory, item).map((gear) => ({ id: gear.id, label: gearLabel(gear), gear }))
      : offhandWeapons(
          String(sheet.weapons ?? "")
            .split(/\r?\n/)
            .map((s) => s.trim()),
          line.trim(),
          combat
        ).map((label) => ({ id: label, label }));
  const offhandOptions = shieldWorn
    ? []
    : candidates.filter(
        ({ gear, label }) =>
          pairRule && (!("critical" in pairRule) || lightweightWeapon(combat, gear?.name ?? label, gear?.lightweight))
      );
  const secondary = offhandOptions.find((option) => option.id === offhand);
  const offProfile = (option: (typeof offhandOptions)[number]) =>
    weaponProfile(option.label, sheet, items, training, combat, option.gear);
  const paired = !!secondary && mode === "melee" && !!pairRule;
  const { sides, offSides, baseIndex } = attackHandDice(
    attackDice,
    profile.sides,
    manualSteps,
    paired ? { ...pairRule, secondary: offProfile(secondary).sides } : undefined
  );
  function chooseOffhand(value: string) {
    setOffhand(value);
    const chosen = offhandOptions.find((option) => option.id === value);
    setOffDamage(chosen ? (offProfile(chosen).damage ?? "") : "");
  }
  const damageParts = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(damage.trim());
  const damageIndex = damageParts ? attackDice.indexOf(Number(damageParts[2])) : -1;
  const eligible = mode === "missile" && profile.closeStrength;
  const strengthDamage = eligible && closeRange ? (dccSheetModifier(sheet, "strength", modifiers) ?? 0) : 0;
  const luckyBonus =
    sheet.luckyWeapon && weaponType(line) === weaponType(String(sheet.luckyWeapon)) ? Number(sheet.fixedLuck) || 0 : 0;
  const augur = combatAugur(sheet, line, modifiers, combat);
  const bonus = (Number(sheet[mode + "Attack"]) || 0) + (item?.attack ?? 0) + luckyBonus + augur.weapon;
  const bonusLabel = maneuverRules?.label ?? "Bonus";
  const deed = deedDie ? " +" + deedDie : "";
  function rollLabel(extra = 0) {
    const modifier = bonus + Number(adjustment) + extra;
    return `d${sides}${automatic || sameRound ? " + " + bonusLabel.toLowerCase() : deed}${modifier ? signed(modifier) : ""}`;
  }
  const dieIndex = attackDice.indexOf(sides);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || shield) return;
    if (deeds && !declaring) {
      setDeclaring(true);
      return;
    }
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
      const { messages } = await api<{ messages: ChatMessage[] }>(
        `/api/rooms/${room}/characters/${character}/weapon-attack`,
        {
          method: "POST",
          body: JSON.stringify({
            itemId: item?.id,
            weapon: line.trim(),
            backstab,
            mightyDeed:
              deeds && maneuver
                ? { name: maneuver, description: input ? description.trim() || undefined : undefined }
                : undefined,
            sameRound: !automatic && sameRound,
            offhand: paired
              ? { itemId: secondary.gear?.id, weapon: secondary.label, sides: offSides, damage: offDamage.trim() }
              : undefined,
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
      onThrow(messages);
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
          setManualSteps(0);
          setAdjustment("0");
          setCloseRange(false);
          setOffhand("");
          setDeclaring(false);
          setManeuver("");
          setDescription("");
          setSameRound(false);
          setTargetAc("");
          setDamage(profile.damage ?? "");
          dialog.current?.showModal();
        }}
      >
        {grantedRule?.name} <DieIcon sides={profile.sides} /> d{profile.sides}
      </button>
      {createPortal(
        <dialog
          ref={dialog}
          style={panel ? dialogStyle(panel) : undefined}
          className={panel ? "dcc-attack-dialog declaring" : "dcc-attack-dialog"}
          aria-label={"Attack with " + dccWeaponLabel(line, canBackstab ? combat.backstabWeapons : undefined)}
        >
          <form onSubmit={submit}>
            {declaring && deeds && maneuverRules && (
              <ManeuverChoice
                rules={maneuverRules}
                options={deeds}
                name={maneuver}
                die={deedDie}
                mode={automatic ? "automatic" : sameRound ? "reuse" : "new"}
                description={description}
                describe={setDescription}
                choose={(v) => {
                  if (panel && v !== maneuver) setDescription("");
                  setManeuver(v);
                }}
              />
            )}
            <div className="dcc-attack-settings" hidden={declaring}>
              <header>
                <h2>{line.trim().split(" (")[0]}</h2>
                <p>
                  Attack bonus {signed(bonus)}
                  {deed && " \u00b7 " + bonusLabel + " " + deed.trim()}
                </p>
              </header>
              {shield && <p role="alert">Unequip your shield before attacking with this two-handed weapon.</p>}
              {grantedRule?.oncePerRound && <small>One additional melee attack per round.</small>}
              {!grantedRule && (
                <fieldset className="dcc-mode">
                  <legend>Attack type</legend>
                  {(["melee", "missile"] as const).map((type) => (
                    <label key={type}>
                      <input
                        type="radio"
                        name="mode"
                        value={type}
                        checked={mode === type}
                        onChange={() => {
                          setMode(type);
                          if (offhand) chooseOffhand("");
                        }}
                      />
                      <span>{type === "melee" ? "Melee" : "Missile"}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {mode === "melee" && !!candidates.length && !offhandOptions.length && (
                <small>
                  {shieldWorn
                    ? "Unequip your shield to fight with two weapons."
                    : "Two-weapon fighting requires a lightweight off-hand weapon. You can mark one as lightweight in the weapon editor."}
                </small>
              )}
              {mode === "melee" && !!offhandOptions.length && (
                <label>
                  Off-hand weapon
                  <select value={offhand} onChange={(e) => chooseOffhand(e.target.value)}>
                    <option value="">Single attack</option>
                    {offhandOptions.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label}
                        {w.gear &&
                          " · " +
                            w.gear.training +
                            " · " +
                            signed(w.gear.attack) +
                            " attack · " +
                            signed(w.gear.extraDamage) +
                            " damage"}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {paired && (
                <small>
                  Agility {String(sheet.agility ?? "—")} · Primary d{sides} · Off hand d{offSides}.{" "}
                  {"critical" in pairRule
                    ? pairRule.critical === "none"
                      ? "Neither hand can crit."
                      : pairRule.critical === "maximum"
                        ? "Only a maximum primary roll that hits can crit."
                        : "Only the primary hand can crit, without expanded threat range."
                    : Number(sheet.agility) >= pairRule.agilityCutoff
                      ? "Primary hand only for critical hits. Double ones fumble."
                      : "A natural " + pairRule.criticalFace + " in either hand always crits. Double ones fumble."}
                  {deed && " Both attacks share one " + bonusLabel.toLowerCase() + " roll."}
                </small>
              )}
              {paired && (
                <label>
                  Off-hand damage (attack d{offSides})
                  <input required value={offDamage} onChange={(e) => setOffDamage(e.target.value)} />
                </label>
              )}
              {deed && automatic && (
                <small>
                  Round {dccRound} · One {bonusLabel.toLowerCase()} roll applies to all your attacks this round.
                </small>
              )}
              {!automatic && reuse && (
                <label>
                  Combat round
                  <select value={sameRound ? "same" : "new"} onChange={(e) => setSameRound(e.target.value === "same")}>
                    <option value="new">First attack — roll {bonusLabel.toLowerCase()} die</option>
                    <option value="same">Additional attack — reuse last {bonusLabel.toLowerCase()}</option>
                  </select>
                </label>
              )}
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
                    onChange={(i) => setManualSteps(i - baseIndex)}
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
                <strong>{paired ? "Primary damage dice" : "Damage dice"}</strong>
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
                  Sheet damage modifier{" "}
                  {signed(
                    (Number(sheet[mode + "Damage"]) || 0) + (item?.extraDamage ?? 0) + strengthDamage + augur.weapon
                  )}
                  {deed && " + " + bonusLabel.toLowerCase() + " roll"}
                </small>
              </div>
            </div>
            {error && <p role="alert">{error}</p>}
            <footer>
              <button
                type="button"
                disabled={busy}
                onClick={() => (declaring ? setDeclaring(false) : dialog.current?.close())}
              >
                {declaring ? (
                  <>
                    <ArrowLeft aria-hidden size={17} />
                    {panel?.backLabel ?? "Back"}
                  </>
                ) : (
                  "Cancel"
                )}
              </button>
              <button
                type="submit"
                disabled={busy || shield || Boolean(declaring && input?.required && !description.trim())}
              >
                {panel && <Dices aria-hidden size={21} />}
                {busy
                  ? "Rolling…"
                  : deeds && !declaring
                    ? (maneuverRules?.dialog?.chooseLabel ?? "Choose " + bonusLabel + "…")
                    : paired
                      ? (panel?.pairedLabel ?? "Roll both attacks")
                      : (panel?.rollLabel.replaceAll("{roll}", rollLabel()) ?? "Roll " + rollLabel())}
              </button>
              {canBackstab && !paired && (
                <button type="submit" value="backstab" className="dcc-backstab-roll" disabled={busy || shield}>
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
            {(key === "damage" || (key === "critical" && combined)) &&
              message.dccAttack?.deed &&
              " (includes " +
                (message.dccAttack.deed.label ?? "bonus") +
                " " +
                signed(message.dccAttack.deed.total) +
                ")"}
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
