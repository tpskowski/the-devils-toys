import type { CharacterSheetDefinition } from "@devils-toys/shared";

type Section = CharacterSheetDefinition["sections"][number];

export function coreRouletteSection(
  system: string,
  profile: string | undefined,
  definition?: CharacterSheetDefinition
) {
  if (system !== "outgunned" || (profile !== undefined && profile !== "core")) return;
  return definition?.sections.find(
    ({ id, fields }) => id === "roulette" && fields.some(({ key, meter }) => key === "lethalBullets" && meter?.check)
  );
}

export function visibleRouletteFields(section: Section, roulette: Section | undefined) {
  return section === roulette ? section.fields.filter(({ key }) => key !== "rouletteNotes") : section.fields;
}

export function LeftForDead({ onReturn, busy }: { onReturn?: () => void; busy?: boolean }) {
  return (
    <section className="character-left-for-dead" data-section="roulette" aria-label="Left for Dead">
      <strong>Left for Dead</strong>
      <p>When the Director and player agree it’s time for the Hero to return, record a Scar under Experiences.</p>
      {onReturn && (
        <button type="button" className="secondary-button" disabled={busy} onClick={onReturn}>
          Back from the Dead
        </button>
      )}
    </section>
  );
}
