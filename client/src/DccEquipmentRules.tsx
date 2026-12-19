import { dccWeaponLabel } from "@devils-toys/shared";
import { Fragment } from "react";
import { DccRuleBook } from "./DccRuleBook";
import { InlineMarkdown } from "./InlineMarkdown";
import "./DccEquipmentRules.css";

import { useAdvancement } from "./PlayRules";

export function DccEquipmentBook({ label, itemId }: { label: string; itemId?: string }) {
  const play = useAdvancement()?.play;
  const equipmentRules = play?.equipmentRules ?? {};
  const aliases = play?.aliases ?? {};
  const name = label
    .trim()
    .replace(/\s+[×x]\s*\d+$/i, "")
    .replace(/\s*\(as [^()]+\)$/i, "")
    .trim();
  const slug = name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-$/, "");
  const key = itemId?.split("/").at(-1) ?? aliases[slug] ?? slug;
  const rule = Object.hasOwn(equipmentRules, key) ? equipmentRules[key] : undefined;
  return rule ? (
    <DccRuleBook label={name}>
      <p>{rule}</p>
    </DccRuleBook>
  ) : null;
}

export function DccPossessionRules({
  value,
  markdown = false,
  weapons = false,
  backstabWeapons,
  attack
}: {
  value: string;
  markdown?: boolean;
  weapons?: boolean;
  backstabWeapons?: Record<string, string>;
  attack?: (line: string) => React.ReactNode;
}) {
  return (
    <>
      {value.split(/\r?\n/).map((line, index) => {
        const label = weapons ? dccWeaponLabel(line, backstabWeapons) : line;
        return (
          <Fragment key={index}>
            {index > 0 && <br />}
            {markdown ? <InlineMarkdown>{label}</InlineMarkdown> : label}
            <DccEquipmentBook label={line} />
            {attack?.(line)}
          </Fragment>
        );
      })}
    </>
  );
}
