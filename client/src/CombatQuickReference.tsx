import { useEffect, useState } from "react";
import { api } from "./api";
import { Modal } from "./Modal";
import { RulesMarkdown } from "./RulesMarkdown";
import { extractRuleHeadings } from "./rules";
import "./CombatQuickReference.css";

export const combatQuickReferenceTitle = "Combat quick reference";

function combatReferenceSections(markdown: string) {
  const headings = extractRuleHeadings(markdown);
  const start = headings.findIndex((heading) => heading.level === 2 && heading.text === combatQuickReferenceTitle);
  if (start < 0) return null;

  const end = headings.slice(start + 1).find((heading) => heading.level <= 2);
  const [intro, ...sections] = markdown
    .split("\n")
    .slice(headings[start].line, end ? end.line - 1 : undefined)
    .join("\n")
    .trim()
    .split(/\n(?=###[ \t])/);
  const tableIndex = sections.findIndex((section) => /^### Success conversion and Grit\r?\n/.test(section));
  const [table] = tableIndex < 0 ? [] : sections.splice(tableIndex, 1);
  return { intro, sections, table };
}

export function CombatQuickReference({ roomId, onClose }: { roomId: number; onClose: () => void }) {
  const [reference, setReference] = useState<ReturnType<typeof combatReferenceSections>>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<string>(`/api/rooms/${roomId}/rules`)
      .then((markdown) => {
        if (active) setReference(combatReferenceSections(markdown));
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  return (
    <Modal title={combatQuickReferenceTitle} showEyebrow={false} wide onClose={onClose}>
      <div className="combat-reference-body markdown">
        {error ? (
          <p className="form-error">Could not load the combat reference. {error}</p>
        ) : reference === undefined ? (
          <p role="status">Loading combat reference…</p>
        ) : reference === null ? (
          <p>This room’s rules don’t include the combat quick reference.</p>
        ) : (
          <>
            <div className="combat-reference-intro">
              <RulesMarkdown markdown={reference.intro} idPrefix="combat-reference-intro" />
            </div>
            <div className="combat-reference-layout">
              {reference.table && (
                <aside
                  className="combat-reference-table"
                  aria-labelledby="combat-reference-table-success-conversion-and-grit"
                >
                  <RulesMarkdown markdown={reference.table} idPrefix="combat-reference-table" />
                </aside>
              )}
              <div className="combat-reference-sections">
                {reference.sections.map((section, index) => (
                  <section key={index}>
                    <RulesMarkdown markdown={section} idPrefix={`combat-reference-${index}`} />
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
