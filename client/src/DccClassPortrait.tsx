import type { CSSProperties } from "react";

const illustrations = import.meta.glob<string>("./assets/dcc-classes/*.svg", {
  eager: true,
  import: "default",
  query: "?url"
});

const captions: Record<string, string> = {
  cleric:
    "Lay hands on the wounded, turn the unholy, and call on your god for miracles. Each failed prayer risks divine disapproval.",
  thief:
    "Slip past guards, pick locks, and strike from hiding. Burn Luck when a job hangs by a thread, then recover spent Luck each night.",
  warrior:
    "Declare a Mighty Deed when you attack. Your deed die can turn a sword stroke into a disarm, a shove, or a blow that unhorses a rider.",
  wizard:
    "Study spells and burn your own strength when a casting needs more power. A spell gone wrong can leave its mark on you forever.",
  dwarf:
    "Read the stonework below ground and fight with weapon and shield. Your shield bash gives you a second chance each round to land a Mighty Deed.",
  elf: "Wield a blade, cast arcane spells, and call on an otherworldly patron. Even the touch of iron can hurt you.",
  halfling:
    "Slip through the dark and fight with a weapon in each hand. Spend your own Luck to tip an ally’s roll in their favor."
};

export function DccClassPortrait({ classKey }: { classKey: string }) {
  const illustration = illustrations[`./assets/dcc-classes/${classKey}.svg`];
  if (!illustration) return null;
  return (
    <>
      <i
        className="dcc-class-portrait"
        aria-hidden="true"
        style={{ "--class-art": `url("${illustration}")` } as CSSProperties}
      />
      <small className="dcc-class-caption" id={`dcc-caption-${classKey}`}>
        {captions[classKey]}
      </small>
    </>
  );
}
