import { DccRuleBook } from "./DccRuleBook";
import { useEffect, useState } from "react";
import { api } from "./api";
import { RulesMarkdown } from "./RulesMarkdown";

export function criticalTableExcerpt(markdown: string, numeral: string) {
  if (!/^(I|II|III|IV|V)$/.test(numeral)) return "";
  // The imported combat pages place each table's caption after its final roll.
  const caption = new RegExp(`^(?:#### )?Crit Table ${numeral}:`, "im").exec(markdown);
  if (!caption) return "";
  const preceding = markdown.slice(0, caption.index);
  const header = preceding.lastIndexOf("**Roll** Result");
  if (header < 0) return "";
  const rows = preceding
    .slice(header)
    .split(/^These footnotes apply/m)[0]
    .trim();
  return /^\*\*Roll\*\* Result\s+\*\*0 or less\*\*/.test(rows) && !/^#/m.test(rows) ? rows : "";
}

export function fumbleTableExcerpt(markdown: string) {
  const heading = /^#### Table 4-2: Fumbles[ \t]*\r?$/im.exec(markdown);
  if (!heading) return "";
  const rows = markdown
    .slice(heading.index + heading[0].length)
    .split(/^#{1,6} /m, 1)[0]
    .trim();
  return /^\*\*Roll\*\* Result\s+\*\*0 or less\*\*/.test(rows) && /^\*\*16\+\*\*/m.test(rows) ? rows : "";
}

type TableSource = { roomId?: number; markdown?: string };

function TableRules({ table, roomId, markdown }: TableSource & { table: string }) {
  const [loaded, setLoaded] = useState<string>();
  useEffect(() => {
    if (markdown || !roomId) return;
    let active = true;
    setLoaded(undefined);
    api<string>(`/api/rooms/${roomId}/rules`)
      .then((rules) => {
        if (active) setLoaded(rules);
      })
      .catch(() => {
        if (active) setLoaded("");
      });
    return () => {
      active = false;
    };
  }, [markdown, roomId]);
  const rules = markdown || loaded;
  const fumble = table === "Fumbles";
  const excerpt = rules && (fumble ? fumbleTableExcerpt(rules) : criticalTableExcerpt(rules, table));
  if (excerpt) return <RulesMarkdown markdown={excerpt} idPrefix={fumble ? "fumbles" : `critical-${table}`} />;
  if (rules === undefined && roomId) return <p>Loading rules…</p>;
  return <p>{fumble ? "Fumble" : "Critical"} table unavailable.</p>;
}

export function DccCombatTableBook({
  field,
  value,
  ...source
}: TableSource & { field: "criticalTable" | "fumbleDie"; value: unknown }) {
  const fumble = field === "fumbleDie";
  const table = fumble
    ? "Fumbles"
    : String(value ?? "")
        .trim()
        .toUpperCase();
  if (!fumble && !/^(I|II|III|IV|V)$/.test(table)) return null;
  return (
    <DccRuleBook label={fumble ? "Table 4-2: Fumbles" : `Critical table ${table}`}>
      <TableRules table={table} {...source} />
    </DccRuleBook>
  );
}
