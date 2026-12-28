import { StarPortrait } from "./PasionPortraits";
import { pasionId } from "./pasion";
import { useAdvancement } from "./PlayRules";
import { displayDccTreasure } from "./DccTreasureFields";
import { DccClassAbility, isClassAbility } from "./DccClassAbility";
import { DccLuckySign } from "./DccLuckySign";
import { trainedWeapons } from "./dcc-weapon-training";
import { sheetEntryLayout } from "./sheet-entry-layout";
import { crewSheetLayout } from "./crew-sheet";
import { gearUses } from "./crew-gear";
import { dccSheetName } from "./dcc-sheet-name";
import { useEffect, useState } from "react";
import { DccGearList } from "./DccInventory";
import { validInventory } from "@devils-toys/shared";
import { DccPossessionRules } from "./DccEquipmentRules";
import { DccSheetSpell, DccSpellbook, SpellbookToggle } from "./DccSheetSpell";
import { api } from "./api";
import { DccCombatTableBook } from "./DccCriticalTableBook";
import { DccAbilityTable } from "./DccAbilityTable";
import { characterFieldApplies, isDccAbility, isDccAbilityModifier } from "@devils-toys/shared";
import { UserRound } from "lucide-react";
import type {
  FunnelRules,
  CharacterRuleContext,
  CharacterSheetDefinition,
  CharacterVice,
  SystemId
} from "@devils-toys/shared";
import { slotIsWeapon, slotWeapon } from "@devils-toys/shared";
import { entryName, readEntries, singularLabel } from "./character-entries";
import { InlineMarkdown } from "./InlineMarkdown";
import { PortraitImage } from "./PortraitImage";
import { PersonalRideSection } from "./PersonalRideSection";
import { coreRouletteSection, LeftForDead, visibleRouletteFields } from "./CoreRouletteSection";
import { WeaponMark } from "./WeaponMark";
import { fieldDisplayValue, meterCapacity, meterCapacityValue } from "./sheet-field-values";
import "./ReadOnlyCharacterSheet.css";

export interface ReadOnlyCharacter {
  id: number;
  ownerAccountId: number | null;
  ownerUsername: string | null;
  name: string;
  sheet: Record<string, unknown>;
  combatTraining?: string[];
  coinUnits?: string[];
  backstabWeapons?: Record<string, string>;
  abilityTable?: { order: FunnelRules["abilityOrder"]; modifiers: number[] };
  sheetDefinition?: CharacterSheetDefinition;
  ruleContext?: CharacterRuleContext;
  portraitUrl: string | null;
  warnings: string[];
  activeBy: { accountId: number; username: string; displayName: string }[];
}

function fixedValue(value: unknown) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  const text = String(value ?? "").trim();
  return text || "—";
}

function pairedStatRows(section: CharacterSheetDefinition["sections"][number]) {
  return section.fields.flatMap((currentField) => {
    if (!currentField.key.endsWith("Current")) return [];
    const statKey = currentField.key.slice(0, -"Current".length);
    const maximumField = section.fields.find((field) => field.key === `${statKey}Max`);
    return maximumField ? [{ label: currentField.label.replace(/\s+current$/i, ""), currentField, maximumField }] : [];
  });
}

function wideSection(section: CharacterSheetDefinition["sections"][number]) {
  return section.fields.some(
    (field) => field.kind === "textarea" || field.kind === "entries" || field.kind === "vices"
  );
}

export function ReadOnlyCharacterSheet({
  character,
  definition: roomDefinition,
  system,
  roomId,
  rulesMarkdown
}: {
  character: ReadOnlyCharacter;
  definition: CharacterSheetDefinition;
  system: SystemId;
  roomId?: number;
  rulesMarkdown?: string;
}) {
  const [requestedRoom, setRequestedRoom] = useState<number>();
  const [loaded, setLoaded] = useState<{ roomId: number; markdown: string }>();
  useEffect(() => {
    if (!roomId || requestedRoom !== roomId || rulesMarkdown) return;
    let active = true;
    api<string>(`/api/rooms/${roomId}/rules`)
      .then((markdown) => {
        if (active) setLoaded({ roomId, markdown });
      })
      .catch(() => {
        if (active) setLoaded({ roomId, markdown: "" });
      });
    return () => {
      active = false;
    };
  }, [requestedRoom, roomId, rulesMarkdown]);
  const advancement = useAdvancement();
  const isDcc = Boolean(character.abilityTable || advancement);
  const definition = character.sheetDefinition ?? roomDefinition;
  const { sections: sheetSections, fullWidthEntries } = sheetEntryLayout(definition, isDcc, character.sheet);
  const crew = system === "boy-problems" ? crewSheetLayout(sheetSections, character.sheet) : undefined;
  const headerId = definition.layout?.kind === "rails" ? definition.layout.headerSection : undefined;
  const header = sheetSections.find((section) => section.id === headerId);
  const roulette = coreRouletteSection(system, character.ruleContext?.profile, definition);
  function renderSection(section: CharacterSheetDefinition["sections"][number]) {
    const dccScores = character.abilityTable && section.id === "abilities";
    if (section === roulette && character.sheet["left-for-dead"] === true) return <LeftForDead key={section.id} />;
    if (system === "outgunned" && section.id === "personal-ride") {
      return <PersonalRideSection key={`${character.id}:${section.id}`} section={section} sheet={character.sheet} />;
    }
    return (
      <section className={`party-sheet-section${wideSection(section) ? " wide" : ""}`} key={section.id}>
        {section !== header && (
          <h4>
            {section.label}
            {section.id === "spells" && <SpellbookToggle />}
          </h4>
        )}
        {dccScores && <DccAbilityTable roomId={roomId} {...character.abilityTable} sheet={character.sheet} />}
        {section.layout === "paired-current-max" ? (
          <dl className="party-sheet-stats">
            {pairedStatRows(section).map(({ label, currentField, maximumField }) => (
              <div key={currentField.key}>
                <dt>{label}</dt>
                <dd>
                  <span>{fixedValue(character.sheet[currentField.key])}</span>
                  <span aria-hidden="true">/</span>
                  <span>{fixedValue(character.sheet[maximumField.key])}</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <dl className="party-sheet-fields">
            {visibleRouletteFields(section, roulette).map((field) => {
              if (!characterFieldApplies(system, field.key, character.sheet)) return null;
              if (isDcc && (field.key === "title" || field.key === "birthAugurModifier")) return null;
              if (isDcc && field.key === "luckyRoll")
                return <DccLuckySign key={field.key} sheet={character.sheet} party />;
              if (isDcc && isClassAbility(section.id, field.key, advancement)) {
                return (
                  <DccClassAbility
                    key={field.key}
                    party
                    section={section.id}
                    fieldKey={field.key}
                    label={field.label}
                    value={character.sheet[field.key]}
                    markdown={rulesMarkdown || (loaded?.roomId === roomId ? loaded?.markdown : "") || ""}
                    loading={Boolean(roomId && !rulesMarkdown && loaded?.roomId !== roomId)}
                    requestRules={() => setRequestedRoom(roomId)}
                  />
                );
              }
              if (
                dccScores &&
                (field.key === "startingLuck" || isDccAbility(field.key) || isDccAbilityModifier(field.key))
              )
                return null;
              if (field.kind === "entries") {
                const entries = readEntries(character.sheet[field.key], isDcc && field.key === "spells");
                const singular = singularLabel(field.label);
                return (
                  <div className="wide party-sheet-entry-field" key={field.key}>
                    {field.label !== section.label && <dt>{field.label}</dt>}
                    <dd>
                      {entries.length ? (
                        <div className="party-sheet-entries">
                          {entries.map((entry, index) => (
                            <article key={index}>
                              {field.key === "spells" && isDcc ? (
                                <DccSheetSpell
                                  index={index}
                                  key={entry.title}
                                  name={entryName(entry, index, singular)}
                                  note={entry.text}
                                  characterClass={character.sheet.class}
                                  lostForDay={entry.lostForDay}
                                  markdown={rulesMarkdown || (loaded?.roomId === roomId ? loaded?.markdown : "") || ""}
                                  loading={Boolean(roomId && !rulesMarkdown && loaded?.roomId !== roomId)}
                                  requestRules={() => setRequestedRoom(roomId)}
                                />
                              ) : (
                                <>
                                  <strong>{entryName(entry, index, singular)}</strong>
                                  {entry.text.trim() && <p>{entry.text}</p>}
                                </>
                              )}
                            </article>
                          ))}
                        </div>
                      ) : (
                        <span className="party-sheet-empty">None recorded.</span>
                      )}
                    </dd>
                  </div>
                );
              }
              if (field.kind === "vices") {
                const vices = Array.isArray(character.sheet[field.key])
                  ? (character.sheet[field.key] as CharacterVice[]).filter((vice) => vice?.name)
                  : [];
                return (
                  <div className="wide party-sheet-entry-field" key={field.key}>
                    <dd>
                      {vices.length ? (
                        vices.map((vice, index) => (
                          <article className="party-sheet-vice" key={index}>
                            <strong>{vice.name}</strong>
                            <p>
                              <b>Triggers:</b> {vice.triggers || "—"}
                            </p>
                            <p>
                              <b>Satisfying:</b> {vice.satisfying || "—"}
                            </p>
                          </article>
                        ))
                      ) : (
                        <span className="party-sheet-empty">None recorded.</span>
                      )}
                    </dd>
                  </div>
                );
              }
              return (
                <div className={field.kind === "textarea" ? "wide" : ""} key={field.key}>
                  <dt>{field.label}</dt>
                  <dd className={field.kind === "textarea" ? "multiline" : ""}>
                    {(field.key === "criticalTable" || field.key === "fumbleDie") && isDcc ? (
                      <span className="dcc-critical-value">
                        {fixedValue(character.sheet[field.key])}
                        <DccCombatTableBook
                          field={field.key}
                          value={character.sheet[field.key]}
                          roomId={roomId}
                          markdown={rulesMarkdown}
                        />
                      </span>
                    ) : isDcc && field.key === "treasure" ? (
                      <InlineMarkdown>
                        {fixedValue(displayDccTreasure(character.sheet.treasure, character.coinUnits))}
                      </InlineMarkdown>
                    ) : isDcc &&
                      section.id === "gear" &&
                      ["equipment", "weapons", "armor"].includes(field.key) &&
                      validInventory(character.sheet.dccInventory) ? (
                      <DccGearList rows={character.sheet.dccInventory} field={field.key} />
                    ) : isDcc && section.id === "gear" && ["equipment", "weapons"].includes(field.key) ? (
                      <div className="dcc-possession-rules">
                        <DccPossessionRules
                          value={fixedValue(character.sheet[field.key])}
                          weapons={field.key === "weapons"}
                          backstabWeapons={character.backstabWeapons}
                          markdown
                        />
                      </div>
                    ) : field.kind === "text" || field.kind === "textarea" ? (
                      <InlineMarkdown>
                        {fixedValue(
                          isDcc && field.key === "trainedWeapon"
                            ? trainedWeapons(character.sheet, character.combatTraining)
                            : character.sheet[field.key]
                        )}
                      </InlineMarkdown>
                    ) : (
                      fixedValue(fieldDisplayValue(field, character.sheet[field.key]))
                    )}
                    {field.meter?.capacityKey &&
                      (() => {
                        const capacity = meterCapacity(
                          field.meter.max,
                          meterCapacityValue(field, definition, character.sheet)
                        );
                        return capacity.configured ? (
                          <small>
                            {" "}
                            ({capacity.available} of {field.meter.max} boxes available
                            {capacity.invalid ? "; correct the capacity value" : ""})
                          </small>
                        ) : null;
                      })()}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </section>
    );
  }

  function renderList(list: CharacterSheetDefinition["lists"][number]) {
    const stored = Array.isArray(character.sheet[list.key]) ? (character.sheet[list.key] as unknown[]) : [];
    const values = list.slots.map((slot, index) => ({
      slot,
      uses: crew && list.key === "gear" ? gearUses(character.sheet, index) : undefined,
      value: fixedValue(stored[index]),
      held: String(stored[index] ?? "").trim()
        ? slotIsWeapon(String(stored[index]), slotWeapon(character.sheet, list.key, index), list)
        : undefined
    }));
    const visible = list.editInDialog ? values.filter((item) => item.value !== "—") : values;
    return (
      <section className="party-sheet-section party-sheet-list" key={list.key}>
        <h4>{list.label}</h4>
        {visible.length ? (
          <dl>
            {visible.map((item) => (
              <div key={item.slot}>
                <dt>{item.slot}</dt>
                <dd>
                  {item.value}
                  {item.uses?.visible && !item.uses.primary && item.uses.spent.length > 0 && (
                    <small>
                      {" "}
                      · {item.uses.spent.filter(Boolean).length} / {item.uses.spent.length} used
                    </small>
                  )}
                  {item.held && <WeaponMark held={item.held} size={13} />}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="party-sheet-empty">None recorded.</p>
        )}
        {crew && list.key === "gear" && (
          <dl>
            {crew.uses.map((field) => (
              <div key={field.key}>
                <dt>{field.label}</dt>
                <dd>{fixedValue(character.sheet[field.key] === true)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>
    );
  }

  const rails = character.abilityTable && definition.layout?.kind === "rails" ? definition.layout : undefined;
  const activeNames = character.activeBy.map((member) => member.displayName).join(", ");

  return (
    <div className={rails ? "party-character-sheet dcc-party-sheet" : "party-character-sheet"}>
      <header className={`party-character-profile${header ? " party-profile-with-details" : ""}`}>
        <div className={`party-character-portrait${character.portraitUrl ? " has-portrait" : ""}`}>
          {character.portraitUrl ? (
            <PortraitImage src={character.portraitUrl} alt={`${character.name} portrait`} />
          ) : system === pasionId && character.sheet.playbook ? (
            <StarPortrait book={String(character.sheet.playbook)} />
          ) : (
            <UserRound aria-hidden="true" />
          )}
        </div>
        <div>
          {!header && <span>Character record</span>}
          <h3>{isDcc ? dccSheetName(character.name, character.sheet) : character.name}</h3>
          {header && renderSection(header)}
          <p>
            {activeNames
              ? `Active: ${activeNames}`
              : character.ownerUsername
                ? `Owned by ${character.ownerUsername}`
                : "Unassigned character"}
          </p>
        </div>
      </header>

      {character.warnings.length > 0 && (
        <section className="party-character-warnings" aria-label="Rules warnings">
          <strong>Check the sheet</strong>
          {character.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </section>
      )}

      <div className={`party-sheet-grid party-sheet-${system}`}>
        {rails
          ? (() => {
              const sections = sheetSections.filter((section) => section !== header);
              const left = rails.left ?? [];
              const right = rails.right?.sections ?? [];
              return (
                <>
                  <div>{sections.filter(({ id }) => left.includes(id)).map(renderSection)}</div>
                  <div>{sections.filter(({ id }) => !left.includes(id) && !right.includes(id)).map(renderSection)}</div>
                  <div>{right.flatMap((id) => sections.filter((section) => section.id === id)).map(renderSection)}</div>
                </>
              );
            })()
          : crew
            ? [crew.goal ? { ...crew.intro, fields: [...crew.intro.fields, crew.goal] } : crew.intro, ...crew.body].map(
                renderSection
              )
            : sheetSections.filter((section) => section !== header).map(renderSection)}
        {definition.lists.map(renderList)}
        {crew && renderSection(crew.legacy)}
      </div>
      {fullWidthEntries.map((field) => {
        const section = (
          <div className="character-workspace-section" key={field.key}>
            {renderSection({ id: field.key, label: field.label, fields: [field] })}
          </div>
        );
        return isDcc && field.key === "spells" ? (
          <DccSpellbook
            key={character.id}
            count={readEntries(character.sheet.spells).length}
            requestRules={() => setRequestedRoom(roomId)}
          >
            {section}
          </DccSpellbook>
        ) : (
          section
        );
      })}
    </div>
  );
}
