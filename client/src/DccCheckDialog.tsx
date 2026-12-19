import { useEffect, useRef, useState } from "react";
import { DieIcon } from "./DiceCountRow";
import {
  onlyTwoHandedWeapons,
  thiefSkill,
  thiefActionDice,
  type CharacterItem,
  type DccAdvancement,
  type FunnelRules,
  dccCheckLabel,
  defaultCheckDice,
  type CheckProfile,
  prepareDccCheck,
  trainingOptions,
  type CheckOptions,
  type DccCheck
} from "@devils-toys/shared";

export function DccCheckDialog({
  stat,
  rules,
  stock,
  sheet,
  modifiers,
  thiefChecks,
  profile = {},
  close,
  roll
}: {
  stat: DccCheck;
  rules?: DccAdvancement;
  stock?: CharacterItem[];
  profile?: CheckProfile;
  thiefChecks?: FunnelRules["thiefChecks"];
  sheet: Record<string, unknown>;
  modifiers: number[];
  close: () => void;
  roll: (options: CheckOptions) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [training, setTraining] = useState<CheckOptions["training"]>("Trained");
  const [twoHanded, setTwoHanded] = useState(() => stat === "initiative" && onlyTwoHandedWeapons(sheet, rules, stock));
  const thief = thiefSkill(stat) ? thiefChecks?.[stat] : undefined;
  const dice = profile.dice ?? defaultCheckDice;
  const actionDice = thiefActionDice(sheet, dice);
  const [actionSides, setActionSides] = useState(dice.base);
  const [applyArmor, setApplyArmor] = useState(!!thief?.armor);
  const [dc, setDc] = useState("");
  const [adjustment, setAdjustment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const luck = stat === "luck";
  const initiative = stat === "initiative";
  const skill = !thief && !initiative && !luck && !stat.endsWith("Save");
  const options = {
    key: stat,
    twoHanded: initiative && twoHanded,
    actionSides: thief ? actionSides : undefined,
    applyArmor: (skill || !!thief) && applyArmor,
    training: skill ? training : undefined,
    dc: dc ? Number(dc) : undefined,
    adjustment: Number(adjustment)
  };
  const check = prepareDccCheck(sheet, modifiers, options, thiefChecks, profile);
  return (
    <dialog
      ref={ref}
      className="dcc-luck-recovery dcc-check"
      aria-label={dccCheckLabel(stat)}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={close}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !check) return;
          setBusy(true);
          try {
            await roll(options);
            ref.current?.close();
          } catch (cause) {
            setError((cause as Error).message);
            setBusy(false);
          }
        }}
      >
        <strong>{dccCheckLabel(stat)}</strong>
        {thief && (
          <>
            <span>{thief.help}</span>
            {actionDice.length > 1 && (
              <label>
                Action die
                <select value={actionSides} onChange={(e) => setActionSides(Number(e.target.value))}>
                  {actionDice.map((sides) => (
                    <option key={sides} value={sides}>
                      d{sides}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {thief.fixedDc === undefined && (
              <fieldset className="dcc-dc-presets">
                <legend>Suggested difficulty</legend>
                {thief.presets.map(({ dc: value, label }) => (
                  <button
                    key={value}
                    type="button"
                    className="secondary-button"
                    aria-pressed={dc === String(value)}
                    onClick={() => setDc(dc === String(value) ? "" : String(value))}
                  >
                    <b>DC {value}</b> {label}
                  </button>
                ))}
              </fieldset>
            )}
          </>
        )}
        {skill && (
          <fieldset>
            <legend>Training</legend>
            {trainingOptions.map((choice, i) => (
              <label key={choice}>
                <input
                  type="radio"
                  name="training"
                  checked={training === choice}
                  onChange={() => setTraining(choice)}
                />
                <DieIcon sides={choice === "Trained" ? dice.base : dice.untrained} />
                {choice} ({"d" + (i === 0 ? dice.base : dice.untrained) + (i === 2 ? " + " + dice.partialBonus : "")})
              </label>
            ))}
          </fieldset>
        )}
        {(skill || thief) && Number(sheet.dccArmorPenalty) !== 0 && !!sheet.dccArmorPenalty && (
          <label>
            <input type="checkbox" checked={applyArmor} onChange={(e) => setApplyArmor(e.target.checked)} />
            Physical activity · armor {String(sheet.dccArmorPenalty)}
          </label>
        )}
        {luck ? (
          check && (
            <span>
              Roll {check.target} or less on 1d{dice.base}.
            </span>
          )
        ) : (
          <>
            {initiative ? (
              <label>
                <input type="checkbox" checked={twoHanded} onChange={(e) => setTwoHanded(e.target.checked)} />
                <DieIcon sides={dice.twoHanded} /> Two-handed weapon (d{dice.twoHanded})
              </label>
            ) : thief?.fixedDc !== undefined ? (
              <span>DC {thief.fixedDc}</span>
            ) : (
              <label>
                DC (optional)
                <input type="number" min="-100" max="100" value={dc} onChange={(e) => setDc(e.target.value)} />
              </label>
            )}
            <label>
              Extra modifier
              <input
                type="number"
                min="-100"
                max="100"
                placeholder="0"
                value={adjustment}
                onChange={(e) => setAdjustment(e.target.value)}
              />
            </label>
          </>
        )}
        {!check && <span>Enter the missing value on your sheet first.</span>}
        {error && <span role="alert">{error}</span>}
        <div className="dcc-luck-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={!check || busy}>
            {check && <DieIcon sides={check.sides} />} Roll {check?.formula} to room
          </button>
        </div>
      </form>
    </dialog>
  );
}
