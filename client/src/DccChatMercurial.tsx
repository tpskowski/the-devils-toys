import { spellSettings } from "@devils-toys/shared";
import { useAdvancement } from "./PlayRules";
import { useState } from "react";
import { mercurialActions, spellCastingStats, spellKey, type ChatMessage } from "@devils-toys/shared";
import { DccMercurialAction } from "./DccMercurialAction";

export interface ChatCaster {
  id: number;
  name: string;
  ownerAccountId: number | null;
  sheet: Record<string, unknown>;
}

export function DccChatMercurial({
  message,
  casters,
  completed
}: {
  message: ChatMessage;
  casters: ChatCaster[];
  completed?: Set<string>;
}) {
  const advancement = useAdvancement();
  const [busy, setBusy] = useState(false);
  const reminder = message.detail
    ?.split("\n")
    .find((line) => line.startsWith("Mercurial magic: "))
    ?.slice("Mercurial magic: ".length);
  if (message.kind !== "roll" || !reminder) return null;
  const cast = message.dccCast;
  const label = message.body.split(" → ")[0];
  // Older messages only recorded the caster and spell in the roll label.
  const matches = casters.flatMap((caster) => {
    if (cast ? caster.id !== cast.characterId : !label.startsWith(caster.name + " casts ")) return [];
    const name = cast?.spell ?? label.slice((caster.name + " casts ").length);
    const spells = Array.isArray(caster.sheet.spells) ? caster.sheet.spells : [];
    return spells.filter((s) => s?.title && spellKey(s.title) === spellKey(name)).map((spell) => ({ caster, spell }));
  });
  if (matches.length !== 1) return null;
  const { caster, spell } = matches[0];
  const magic = spellSettings(advancement?.play);
  if (!magic) return null;
  const scores = spellCastingStats(caster.sheet, undefined, spell.title, spell.text, advancement).effects;
  const descriptions = reminder.split(" · ");
  return (
    <>
      {scores.map((score, index) => {
        const text = descriptions[index];
        // These choices modify the spell check and belong before the cast.
        if (
          !text ||
          (cast && cast.effects[index] !== score) ||
          !mercurialActions(score, magic.actions).length ||
          [magic.persistentCondition, magic.variableDie, magic.karma].includes(score)
        )
          return null;
        if (score === magic.burst && !/ · (?:Success|Critical success)$/.test(message.body)) return null;
        return (
          <DccMercurialAction
            key={index}
            name={spell.title}
            score={score}
            index={index}
            text={text}
            completedSteps={[...(completed ?? []), ...(cast?.rolledSteps ?? [])]}
            sourceId={message.id}
            expectedEffect={text.split(".")[0]}
            initial={spell.mercurialState?.[index + "-" + score]}
            endpoint={`/api/rooms/${message.roomId}/characters/${caster.id}/mercurial-effect`}
            busy={busy}
            setBusy={setBusy}
            apply={() => {}}
          />
        );
      })}
    </>
  );
}
