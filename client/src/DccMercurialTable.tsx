import { mercurialEffect, type DccMercurialRoll } from "@devils-toys/shared";

export function DccMercurialTable({
  rows,
  markdown,
  onEdit
}: {
  rows: DccMercurialRoll[];
  markdown: string;
  onEdit?: (row: DccMercurialRoll, roll: number) => void;
}) {
  return (
    <section aria-label="Mercurial magic results">
      <p>Each spell keeps its own effect. The adjustment is the caster’s Luck modifier × 10.</p>
      <div className="dcc-mercurial-results">
        <table>
          <thead>
            <tr>
              <th>Spell</th>
              <th>d100</th>
              <th>Luck adjustment</th>
              <th>Total</th>
              <th>Effect</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>
                  {onEdit ? (
                    <select
                      aria-label={"Mercurial d100 for " + row.name}
                      value={row.roll}
                      onChange={(event) => onEdit(row, Number(event.target.value))}
                    >
                      {Array.from({ length: 100 }, (_, i) => (
                        <option key={i + 1}>{i + 1}</option>
                      ))}
                    </select>
                  ) : (
                    row.roll
                  )}
                </td>
                <td>
                  {row.adjustment > 0 ? "+" : ""}
                  {row.adjustment}
                </td>
                <td>{row.total}</td>
                <td>
                  {mercurialEffect(markdown, row.total) ?? "Consult Table 5-2 for this result."}
                  {row.extra && (
                    <ul>
                      {row.extra.map((extra, i) => (
                        <li key={i}>
                          <strong>
                            {extra.dice.join(" + ")}
                            {row.adjustment !== 0
                              ? " (" + (row.adjustment > 0 ? "+" : "") + row.adjustment + " Luck)"
                              : ""}{" "}
                            → {extra.total}
                          </strong>
                          {" · "}
                          {mercurialEffect(markdown, extra.total)}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
