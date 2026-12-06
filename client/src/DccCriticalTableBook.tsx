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

function CriticalTableRules({ value, roomId, markdown }: { value: unknown; roomId?: number; markdown?: string }) {
  const numeral = String(value ?? "")
    .trim()
    .toUpperCase();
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
  if (!/^(I|II|III|IV|V)$/.test(numeral)) return null;
  const rules = markdown || loaded;
  const excerpt = rules && criticalTableExcerpt(rules, numeral);
  return (
    <>
      {excerpt ? (
        <RulesMarkdown markdown={excerpt} idPrefix={`critical-${numeral}`} />
      ) : (
        <p>{rules === undefined && roomId ? "Loading rules…" : "Critical table unavailable."}</p>
      )}
    </>
  );
}

export function DccCriticalTableBook(props: Parameters<typeof CriticalTableRules>[0]) {
  const numeral = String(props.value ?? "")
    .trim()
    .toUpperCase();
  if (!/^(I|II|III|IV|V)$/.test(numeral)) return null;
  return (
    <DccRuleBook label={`Critical table ${numeral}`}>
      <CriticalTableRules {...props} />
    </DccRuleBook>
  );
}
