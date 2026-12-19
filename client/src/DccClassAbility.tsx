import { useAdvancement } from "./PlayRules";
import { useId } from "react";
import { powerText } from "./DccClericReview";
import { DccRuleBook } from "./DccRuleBook";
import { RulesMarkdown } from "./RulesMarkdown";

import type { DccAdvancement, PlayRules } from "@devils-toys/shared";
export function isClassAbility(section: string, key: string, rules?: DccAdvancement) {
  return !!rules?.classes[section] && !!rules.play && Object.hasOwn(rules.play.abilityHeadings, key);
}

export function classAbilityRules(markdown: string, section: string, key: string, play?: PlayRules) {
  const power = play?.powers.find((power) => power.key === key);
  if (power) return powerText(markdown, power);
  if (play?.abilityHelp[key]) return play.abilityHelp[key];
  const heading = play?.abilityOverrides[section]?.[key] ?? play?.abilityHeadings[key];
  if (!heading) return;
  const source = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (play?.abilitySections.includes(key)) {
    return markdown
      .split(new RegExp("^#### " + source + "[ \\t]*\\r?$", "m"))[1]
      ?.split(/^#{1,4} /m)[0]
      .trim();
  }
  const chapter = play?.abilityChapters[key] ?? section;
  const pages = markdown.split(/^### (.+?) · page \d+[ \t]*\r?$/gm);
  let text = "";
  for (let i = 1; i < pages.length; i += 2) {
    if (pages[i].toLowerCase() === chapter) text += pages[i + 1];
  }
  // Some abilities continue past the class name printed at a page break.
  text = text.replace(/^#### [A-Z ]+\r?$/gm, "");
  const match = new RegExp("^(?:#### " + source + "\\s*$|" + source + ":)[ \\t]*", "im").exec(text);
  return (
    match &&
    text
      .slice(match.index + match[0].length)
      .split(/^(?:#{1,4} |[A-Z][\w ’’-]{0,36}:)/m)[0]
      .trim()
  );
}

function AbilityText({
  markdown,
  section,
  fieldKey,
  loading
}: {
  markdown: string;
  section: string;
  fieldKey: string;
  loading: boolean;
}) {
  const id = useId();
  const rules = classAbilityRules(markdown, section, fieldKey, useAdvancement()?.play);
  return rules ? (
    <RulesMarkdown markdown={rules} idPrefix={id} />
  ) : (
    <p>{loading ? "Loading rules…" : "Ability rules unavailable."}</p>
  );
}

export function DccClassAbility({
  section,
  fieldKey,
  label,
  value,
  markdown,
  loading,
  requestRules,
  roll,
  party
}: {
  section: string;
  fieldKey: string;
  label: string;
  value: unknown;
  markdown: string;
  loading: boolean;
  requestRules: () => void;
  roll?: React.ReactNode;
  party?: boolean;
}) {
  const Name = party ? "dt" : "span";
  const Detail = party ? "dd" : "span";
  const text = String(value ?? "").trim();
  return (
    <div className="dcc-class-ability wide">
      <Name className="dcc-class-ability-name">{label}</Name>
      <Detail className="dcc-class-ability-detail">
        {text && text !== "—" && text !== "-" && <span>{text}</span>}
        {roll}
        <span onMouseEnter={requestRules} onFocus={requestRules} onClick={requestRules}>
          <DccRuleBook label={label}>
            <AbilityText markdown={markdown} section={section} fieldKey={fieldKey} loading={loading} />
          </DccRuleBook>
        </span>
      </Detail>
    </div>
  );
}
