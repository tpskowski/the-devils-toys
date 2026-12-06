import { dccInteger } from "@devils-toys/shared";
import { DccRuleBook } from "./DccRuleBook";

export function DccLuckySign({
  sheet,
  party = false,
  onChange
}: {
  sheet: Record<string, unknown>;
  party?: boolean;
  onChange?: (key: string, value: string | number) => void;
}) {
  const raw = String(sheet.luckyRoll ?? "").trim();
  const colon = raw.indexOf(":");
  const sign = colon < 0 ? raw : raw.slice(0, colon).trim();
  const roll = (colon < 0 ? raw : raw.slice(colon + 1)).trim().replace(/\*+$/, "");
  const modifier = dccInteger(sheet.birthAugurModifier);
  const signed = modifier === undefined ? "" : modifier >= 0 ? "+" + modifier : String(modifier);
  const Caption = party ? "dt" : "div";
  const Value = party ? "dd" : "div";
  return (
    <div className={party ? "wide" : "character-sheet-field wide-field"}>
      <Caption className="character-field-label">
        <label>Lucky sign</label>
        {sign && (
          <DccRuleBook label={sign}>
            <p>
              {roll} {signed}
            </p>
            <p>This roll uses your starting Luck modifier, even when your current Luck changes.</p>
            {roll === "Magical healing" && (
              <p>
                For clerics this applies to healing performed. For other characters it applies to magical healing
                received.
              </p>
            )}
            {["Critical hit tables", "Fumbles"].includes(roll) && (
              <p>Luck already affects this roll. This sign doubles its usual Luck modifier.</p>
            )}
          </DccRuleBook>
        )}
      </Caption>
      <Value className="character-play-value">
        {onChange ? (
          <>
            <input
              aria-label="Lucky sign and affected roll"
              value={String(sheet.luckyRoll ?? "")}
              onChange={(event) => onChange("luckyRoll", event.target.value)}
            />
            <input
              aria-label="Lucky sign modifier"
              type="number"
              value={modifier ?? ""}
              onChange={(event) =>
                onChange("birthAugurModifier", event.target.value === "" ? "" : Number(event.target.value))
              }
            />
          </>
        ) : roll ? (
          [roll, signed].filter(Boolean).join(" ")
        ) : (
          "�"
        )}
      </Value>
    </div>
  );
}
