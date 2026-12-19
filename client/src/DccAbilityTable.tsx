import { useAdvancement } from "./PlayRules";
import { Fragment, useId, useRef, useState } from "react";
import { DccPageBook } from "./DccPageBook";
import { DccRuleBook } from "./DccRuleBook";
import { dccAbilities, dccInteger, dccSheetModifier } from "@devils-toys/shared";
import "./DccAbilityTable.css";

export function DccAbilityTable({
  sheet,
  roomId,
  modifiers,
  order = dccAbilities,
  onChange,
  renderRoll,
  onAdjustLuck
}: {
  renderRoll?: (key: (typeof dccAbilities)[number]) => React.ReactNode;
  roomId?: number;
  sheet: Record<string, unknown>;
  order?: readonly (typeof dccAbilities)[number][];
  modifiers?: number[];
  onAdjustLuck?: (value: number, starting: number) => void;
  onChange?: (key: string, value: number | "") => void;
}) {
  const current = dccInteger(sheet.luck);
  const starting = dccInteger(sheet.startingLuck) ?? current;
  const recoveryDialog = useRef<HTMLDialogElement>(null);
  const promptId = useId();
  const [amount, setAmount] = useState("1");
  const advancement = useAdvancement();
  const play = advancement?.play;
  const naturalRecovery =
    !!advancement?.classes[String(sheet.class)]?.promotion.nightlyLuck || (!!sheet.nightlyLuck && !advancement);
  const cls = String(sheet.class || "zero");
  const className = cls === "zero" ? "Level 0 character" : cls.charAt(0).toUpperCase() + cls.slice(1);
  const missing = (starting ?? 0) - (current ?? 0);
  const points = Number(amount);
  const validRecovery = Number.isSafeInteger(points) && points >= 1 && points <= missing;
  function recover() {
    if (!onAdjustLuck || current === undefined || starting === undefined || !validRecovery) return;
    onAdjustLuck(current + points, starting);
    recoveryDialog.current?.close();
  }
  const rules = play?.luckHelp[cls] ?? play?.luckHelp.default;
  const links = play?.luckLinks[cls] ?? play?.luckLinks.default;
  return (
    <>
      <table className="dcc-ability-table" aria-label="Ability scores">
        <thead>
          <tr>
            <th scope="col">Stat</th>
            <th scope="col">Score</th>
            <th scope="col">Modifier</th>
          </tr>
        </thead>
        <tbody>
          {order.map((key) => {
            const label = key[0].toUpperCase() + key.slice(1);
            const value = String(sheet[key] ?? "");
            const modifier = dccSheetModifier(sheet, key, modifiers);
            return (
              <Fragment key={key}>
                <tr>
                  <th scope="row">
                    {label}
                    {renderRoll?.(key)}
                  </th>
                  <td>
                    {onChange ? (
                      <input
                        type="number"
                        aria-label={label}
                        value={value}
                        onChange={(event) => onChange(key, event.target.value === "" ? "" : Number(event.target.value))}
                      />
                    ) : (
                      value || "—"
                    )}
                    {key === "luck" && (
                      <>
                        {" "}
                        /{" "}
                        {onChange ? (
                          <input
                            type="number"
                            aria-label="Starting Luck"
                            value={starting ?? ""}
                            onChange={(event) =>
                              onChange("startingLuck", event.target.value === "" ? "" : Number(event.target.value))
                            }
                          />
                        ) : (
                          (starting ?? "—")
                        )}
                      </>
                    )}
                  </td>
                  <td>{modifier === undefined ? "—" : modifier > 0 ? "+" + modifier : modifier}</td>
                </tr>
                {key === "luck" && (
                  <tr>
                    <td colSpan={3}>
                      <div className="dcc-luck-actions">
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={!onAdjustLuck || current === undefined || current <= 0}
                          title="Burn 1 Luck"
                          onClick={() => onAdjustLuck?.(current! - 1, starting!)}
                        >
                          Burn
                        </button>
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={
                            !onAdjustLuck || current === undefined || starting === undefined || current >= starting
                          }
                          title={naturalRecovery ? "Recover 1 Luck" : "Recover Luck"}
                          aria-haspopup={naturalRecovery ? undefined : "dialog"}
                          onClick={() => {
                            if (naturalRecovery) onAdjustLuck?.(current! + 1, starting!);
                            else {
                              setAmount("1");
                              recoveryDialog.current?.showModal();
                            }
                          }}
                        >
                          Recover
                        </button>
                        <DccRuleBook label="Burning and recovering Luck">
                          <p>
                            {rules}{" "}
                            {links?.map((link) => (
                              <DccPageBook key={link.anchor} roomId={roomId} {...link} />
                            ))}
                          </p>
                        </DccRuleBook>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!naturalRecovery && onAdjustLuck && (
        <dialog ref={recoveryDialog} className="dcc-luck-recovery" aria-labelledby={promptId}>
          <p id={promptId}>{className} does not recover luck naturally, how much luck did DM say to recover?</p>
          <div className="dcc-luck-amount">
            <button
              type="button"
              className="secondary-button"
              aria-label="Decrease Luck recovery"
              disabled={points <= 1}
              onClick={() => setAmount(String(Math.max(1, Math.min(missing, Math.floor(points) - 1))))}
            >
              −
            </button>
            <input
              type="number"
              aria-label="Luck to recover"
              min={1}
              max={missing}
              step={1}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  recover();
                }
              }}
            />
            <button
              type="button"
              className="secondary-button"
              aria-label="Increase Luck recovery"
              disabled={points >= missing}
              onClick={() => setAmount(String(Math.min(missing, Math.max(1, Math.floor(points) + 1))))}
            >
              +
            </button>
          </div>
          <div className="dcc-luck-actions">
            <button type="button" className="secondary-button" onClick={() => recoveryDialog.current?.close()}>
              Cancel
            </button>
            <button type="button" className="primary-button" disabled={!validRecovery} onClick={recover}>
              Confirm
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
