import { dccAbilities, dccSheetModifier } from "@devils-toys/shared";
import "./DccAbilityTable.css";

export function DccAbilityTable({
  sheet,
  modifiers,
  order = dccAbilities,
  onChange
}: {
  sheet: Record<string, unknown>;
  order?: readonly (typeof dccAbilities)[number][];
  modifiers?: number[];
  onChange?: (key: string, value: number | "") => void;
}) {
  return (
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
            <tr key={key}>
              <th scope="row">{label}</th>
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
              </td>
              <td>
                {modifier === undefined ? "—" : modifier > 0 ? "+" + modifier : modifier}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
