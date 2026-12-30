import { DccTreasureFields, displayDccTreasure } from "./DccTreasureFields";
import { DccManualBuild } from "./DccManualBuild";
import { DccClassAbility, isClassAbility } from "./DccClassAbility";
import { DccDisapprovalTracker } from "./DccDisapprovalTracker";
import { DccLuckySign } from "./DccLuckySign";
import { trainedWeapons } from "./dcc-weapon-training";
import { DccInstafunnel } from "./DccInstafunnel";
import { sheetEntryLayout } from "./sheet-entry-layout";
import { RuleBook, RuleTray, SheetRuleContext } from "./DccRuleBook";
import { dccNameParts, dccSheetName } from "./dcc-sheet-name";
import { DccSpellCast } from "./DccSpellCast";
import { DccSheetSpell, DccSpellbook, SpellbookToggle } from "./DccSheetSpell";
import { DccCombatTableBook } from "./DccCriticalTableBook";
import { CharacterDeleteDialog } from "./CharacterDeleteDialog";
import { useDialogEscape } from "./useDialogEscape";
import {
  characterFieldApplies,
  dccInteger,
  dccLuckyWeaponTypes,
  fullRecoveryChanges,
  entryMarkLimit,
  recoveryOption
} from "@devils-toys/shared";
import { EntryMarkPicker } from "./EntryMarkPicker";
import { type PowerEntry, powerText } from "./DccClericReview";
import { DieIcon } from "./DiceCountRow";
import { DccCheckDialog } from "./DccCheckDialog";
import { thiefSkill, dccDeedDie, dccSaves, dccCheckLabel, type DccCheck } from "@devils-toys/shared";
import { DccAbilityTable } from "./DccAbilityTable";
import { DccLevelButton, DccLevelUp, DccXpTarget } from "./DccLevelUp";
import { DccGearList } from "./DccInventory";
import { checkProfile, classProfile, readGear, gearLabel, gearPatch, equipmentAttack } from "@devils-toys/shared";
import { DccWeaponAttack } from "./DccWeaponAttack";
import { DccPossessionRules } from "./DccEquipmentRules";
import { DccOccupationHelp } from "./DccOccupationHelp";
import { DccFunnelAlignment } from "./DccFunnelAlignment";
import { Modal } from "./Modal";
import { DccStartingLevel, DccOutfitter } from "./DccBuildCharacter";
import type { DccAdvancement } from "@devils-toys/shared";
import { dccAbilityModifier, isDccAbility, isDccAbilityModifier } from "@devils-toys/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  ArrowLeftRight,
  BookOpen,
  Check,
  Dices,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UserMinus,
  UserRound,
  X
} from "lucide-react";
import type {
  CharacterEntry,
  CharacterEntryOption,
  CharacterFieldDefinition,
  CharacterItem,
  CharacterSheetDefinition,
  CharacterVice,
  ChatMessage,
  CreationDraft,
  CoreSpotlightAction,
  CoreRoulettePending,
  CoreHeroChoices,
  CoreHeroCreation,
  CoreAdvancementChoice,
  CoreAdvancementGrant,
  CoreMilestone,
  ItemClassification,
  ItemTrait,
  ResolvedCreationDefinition,
  SystemId
} from "@devils-toys/shared";
import type { SlotWeaponDetail } from "@devils-toys/shared";
import {
  concurrentCharacterFields,
  CORE_MILESTONES,
  CORE_MILESTONE_LABELS,
  coreConditionFields,
  coreResourceCounts,
  setSlotWeapon,
  slotWeapon,
  splitItemLabel,
  weaponOverrideKey
} from "@devils-toys/shared";
import { api, ApiError } from "./api";
import { CharacterBuilder } from "./CharacterBuilder";
import { clearWizardDraft, useWizardExit } from "./WizardExit";
import { CrewEmblem, CrewPersonality, CrewPortrait, CrewRollDialog, type CrewApproach } from "./CrewProfile";
import { CrewPortraitPicker, crewPortraitSource, syncCrewPortrait } from "./CrewPortraitPicker";
import { CrewPronouns } from "./CrewPronouns";
import { diceTexturePreviewStyle } from "./dice-texture-assets";
import type { DiceAppearance } from "@devils-toys/shared";
import { crewSheetLayout } from "./crew-sheet";
import { CrewGear } from "./CrewGear";
import { PacketInvitation, PacketPortraitPicker, StarPortrait, syncPacketPortrait } from "./PacketPortraits";
import { generateName, type SystemCapabilities, resolvePacketGuide } from "@devils-toys/shared";
import { mirrored } from "./PacketPortraits";
import { CrewInvitation } from "./CrewInvitation";
import { portraitHeaders, uploadCharacterPortrait } from "./character-portrait";
import { crewSteps } from "./CrewBuilder";
import { CoreHeroBuilder } from "./CoreHeroBuilder";
import { CoreAdvancementForm } from "./CoreAdvancementForm";
import { CharacterItemEditor } from "./CharacterItemEditor";
import { RulesMarkdown } from "./RulesMarkdown";
import { PortraitImage } from "./PortraitImage";
import { PersonalRideSection } from "./PersonalRideSection";
import { coreRouletteSection, LeftForDead, visibleRouletteFields } from "./CoreRouletteSection";
import { WeaponMark } from "./WeaponMark";
import { WeaponSelector } from "./WeaponSelector";
import { appendEntry, entryName, readEntries, removeEntry, singularLabel, updateEntry } from "./character-entries";
import { characterItemsForSlot, slotClassification, weaponTraitSuggestions } from "./character-items";
import { canEditCharacter, canRollAttack } from "./character-permissions";
import { groupRoster } from "./character-roster";
import { currentsToBackfill } from "./character-stats";
import { rebaseCharacterDraft, type CharacterDraft } from "./character-draft";
import { saveSetupForField, type SaveRollSetup } from "./save-roll";
import { rollableDamage, rollWeapon } from "./weapon-roll";
import { findRuleAnchorId, findRuleExcerpt, rulesAnchorPath, rulesQueryForField as fieldRulesQuery } from "./rules";
import { useRoomTags } from "./room-tags";
import { TagField } from "./TagField";
import "./CharacterModal.css";
import "./SheetFolio.css";
import "./CrewSheet.css";
import { SheetMeter } from "./SheetMeter";
import { fieldDisplayValue, meterCapacityValue } from "./sheet-field-values";
import { unlockMeterCheckAudio } from "./meter-check-audio";
import { meterCheckCounts, pendingMeterChecks } from "./meter-check-request";
import { CharacterRuleContextEditor, type CharacterContextChoices } from "./CharacterRuleContextEditor";
import type { CharacterRuleContext } from "@devils-toys/shared";

interface Character {
  creationRevision?: string;
  link?: {
    side: "real" | "avatar";
    label: string;
    counterpartId: number;
    sharedFields: string[];
    sharedRevision: number;
  };
  ruleContext?: CharacterRuleContext;
  requiredModules?: string[];
  lockedResolutions?: Record<string, string>;
  sheetDefinition?: CharacterSheetDefinition;
  id: number;
  ownerAccountId: number | null;
  ownerUsername: string | null;
  poolRoomId: number | null;
  name: string;
  sheet: Record<string, unknown>;
  portraitUrl: string | null;
  portraitFilename: string | null;
  warnings: string[];
  /** How far the builder has got, or null for a character that was typed or is finished. */
  creation: CreationDraft | null;
  activeBy: { accountId: number; username: string; displayName: string }[];
  updatedAt: string;
}

interface CharacterResponse extends SystemCapabilities {
  dccAdvancement?: DccAdvancement;
  coreHeroCreation?: CoreHeroCreation;
  coreAdvancements?: CoreAdvancementGrant[];
  entryCatalogues?: Record<string, CharacterEntryOption[]>;
  characterLinkChoices?: { modeId: string; label: string; sharedFields: string[] }[];
  ruleContextChoices?: CharacterContextChoices;
  newCharacterContext?: CharacterRuleContext;
  unavailableCharacters?: { id: number; name: string; reason: string }[];
  characters: Character[];
  activeCharacterId: number | null;
  partyLabel: string;
  sheetDefinition: CharacterSheetDefinition;
  itemCatalogue: Record<string, CharacterItem[]>;
  viceCatalogue: CharacterVice[];
  /** Null where the system declares no creation, which leaves New character the only door. */
  dccFunnel?: boolean;
  creationDefinition: ResolvedCreationDefinition | null;
}

function SheetRuleText({
  heading,
  power,
  markdown,
  loading,
  error,
  prefix
}: {
  heading: string;
  power?: PowerEntry;
  markdown: string;
  loading: boolean;
  error: string;
  prefix: string;
}) {
  const excerpt = useMemo(
    () => (power && powerText(markdown, power)) ?? findRuleExcerpt(markdown, heading),
    [markdown, heading, power]
  );
  if (loading) return <p>Loading rules…</p>;
  if (error) return <p className="form-error">Rules unavailable: {error}</p>;
  return excerpt ? <RulesMarkdown markdown={excerpt} idPrefix={prefix} /> : <p>No matching rule section.</p>;
}

const portraitUploadLimitBytes = 5 * 1024 * 1024;
const portraitTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const newCharacterName = "New character";

function entryHandle(fieldKey: string, index: number) {
  return `${fieldKey}:${index}`;
}

function entryHandlePosition(handle: string, fieldKey: string) {
  if (!handle.startsWith(`${fieldKey}:`)) return undefined;
  const position = Number(handle.slice(fieldKey.length + 1));
  return Number.isInteger(position) ? position : undefined;
}

type PartialRecovery = NonNullable<NonNullable<CharacterSheetDefinition["sections"][number]["recovery"]>["partial"]>;

function RecoveryOption({
  choice,
  conditions,
  disabled,
  onApply
}: {
  choice: PartialRecovery["options"][number];
  conditions: { key: string; label: string }[];
  disabled: boolean;
  onApply: (bonuses: string[], condition?: string) => void;
}) {
  const [bonuses, setBonuses] = useState<string[]>([]);
  const [condition, setCondition] = useState("");
  const selected = conditions.find((c) => c.key === condition)?.key ?? conditions[0]?.key;
  return (
    <fieldset disabled={disabled}>
      <legend>{choice.label}</legend>
      {[...new Set(choice.rolls.flatMap((r) => r.bonusDice ?? []))].map((label) => (
        <label key={label}>
          <input
            type="checkbox"
            checked={bonuses.includes(label)}
            onChange={(e) => setBonuses(e.target.checked ? [...bonuses, label] : bonuses.filter((b) => b !== label))}
          />
          {label}
        </label>
      ))}
      {conditions.length > 0 && (
        <label>
          Condition to clear
          <select value={selected} onChange={(e) => setCondition(e.target.value)}>
            {conditions.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="button" onClick={() => onApply(bonuses, selected)}>
        Apply recovery
      </button>
    </fieldset>
  );
}

function rulesQueryForSection(section: CharacterSheetDefinition["sections"][number]) {
  if (section.rulesQuery !== undefined) return section.rulesQuery;
  const keys = new Set(section.fields.map((field) => field.key));
  if (keys.has("background")) return "Background";
  if (keys.has("level") || keys.has("xp")) return "Experience Points";
  if ([...keys].some((key) => /^(str|dex|wil)/.test(key))) return "Ability Scores";
  if ([...keys].some((key) => /^armor/.test(key))) return "Armor";
  if (keys.has("gp") || keys.has("sp") || keys.has("cp")) return "Wealth & Treasure";
  if (keys.has("fatigue") || keys.has("deprived")) return "Deprivation & Fatigue";
  if (keys.has("abilities")) return "About Talents";
  return section.label;
}

/** Fields whose rule is narrower than their section's, so they carry their own reminder. */
function rulesQueryForField(field: CharacterSheetDefinition["sections"][number]["fields"][number]) {
  return field.rulesQuery ?? fieldRulesQuery(field.key);
}

/** A section drops its own reminder once every field carries one. */
function hasFieldRules(section: CharacterSheetDefinition["sections"][number]) {
  return section.fields.length > 0 && section.fields.every((field) => rulesQueryForField(field) !== undefined);
}

function rulesQueryForList(list: CharacterSheetDefinition["lists"][number]) {
  if (list.rulesQuery !== undefined) return list.rulesQuery;
  // Monolith calls the carried-gear rule INVENTORY and the augmentation rule BODY SOCKETS.
  if (list.key === "augmentations") return "Body Sockets";
  if (list.key === "equipment" || list.key === "inventory") return "Inventory";
  return list.label;
}

function isWideSection(section: CharacterSheetDefinition["sections"][number]) {
  return section.fields.some(
    (field) => field.kind === "textarea" || field.kind === "entries" || field.kind === "vices"
  );
}

function fieldWidthClass(kind: CharacterSheetDefinition["sections"][number]["fields"][number]["kind"]) {
  if (kind === "textarea") return "wide-field";
  // A tick box is narrower than any caption it could carry, so it is sized by
  // its caption rather than cutting one short: "Critical …" names nothing.
  if (kind === "checkbox") return "narrow-field toggle-field";
  if (kind === "number") return "narrow-field";
  return "";
}

function pairedStatRows(section: CharacterSheetDefinition["sections"][number]) {
  return section.fields.flatMap((currentField) => {
    if (!currentField.key.endsWith("Current")) return [];
    const statKey = currentField.key.slice(0, -"Current".length);
    const maximumField = section.fields.find((field) => field.key === `${statKey}Max`);
    if (!maximumField) return [];
    return [
      {
        label: currentField.label.replace(/\s+current$/i, ""),
        currentField,
        maximumField
      }
    ];
  });
}

export function CharacterModal({
  roomId,
  diceLook,
  onCrewRoll,
  sheetRolls,
  onSheetRoll,
  system,
  role,
  readOnly = false,
  accountId,
  revision,
  activeEncounter,
  initialCharacterId,
  onAcceptInvitation,
  onRollSave,
  onRolled,
  traits,
  onClose
}: {
  roomId: number;
  diceLook: DiceAppearance;
  sheetRolls?: import("@devils-toys/shared").DiceRules["sheetRolls"];
  onSheetRoll?: (characterId: number, id: string) => void;
  onCrewRoll: (characterId: number, approach: CrewApproach) => void;
  system: SystemId;
  role: "gm" | "player";
  readOnly?: boolean;
  accountId: number;
  revision: number;
  activeEncounter?: import("./EncounterPage").EncounterRecord;
  initialCharacterId?: number;
  onAcceptInvitation?: () => void;
  onRollSave: (setup: SaveRollSetup) => void;
  /** Files a weapon's damage roll in the room's log. */
  onRolled: (message: ChatMessage) => void;
  /** What this system's weapon words mean, for the marks beside its slots. */
  traits: readonly ItemTrait[];
  onClose: () => void;
}) {
  function roundFor(character: number) {
    return activeEncounter?.combatants.some(
      (actor) => actor.included && actor.kind === "character" && actor.sourceId === character
    )
      ? activeEncounter.dccRound
      : undefined;
  }
  const escapeRef = useDialogEscape(() => void keepAndClose());
  const slotEscapeRef = useDialogEscape(() => setSlotDialogKey(undefined));
  const [characters, setCharacters] = useState<Character[]>([]);
  const [roomDefinition, setRoomDefinition] = useState<CharacterSheetDefinition>();
  const [contextChoices, setContextChoices] = useState<CharacterContextChoices>();
  const [newContext, setNewContext] = useState<CharacterRuleContext>();
  const [newProfile, setNewProfile] = useState("");
  const [entryCatalogues, setEntryCatalogues] = useState<Record<string, CharacterEntryOption[]>>({});
  const [entryFilters, setEntryFilters] = useState<Record<string, string>>({});
  const [linkChoices, setLinkChoices] = useState<NonNullable<CharacterResponse["characterLinkChoices"]>>([]);
  const [avatarName, setAvatarName] = useState("");
  const [avatarProfile, setAvatarProfile] = useState("");
  const [unavailable, setUnavailable] = useState<{ id: number; name: string; reason: string }[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [partyLabel, setPartyLabel] = useState("Party");
  const [showAllCharacters, setShowAllCharacters] = useState(false);
  const [selectedId, setSelectedId] = useState<number>();
  const [draftCharacterId, setDraftCharacterId] = useState<number>();
  const [name, setName] = useState("");
  const [sheet, setSheet] = useState<Record<string, unknown>>({});
  const [spotlightCondition, setSpotlightCondition] = useState("");
  const [spotlightStatus, setSpotlightStatus] = useState<{ section: string; text: string }>();
  const [roulettePending, setRoulettePending] = useState<CoreRoulettePending[]>([]);
  const [rouletteStatus, setRouletteStatus] = useState<string>();
  const spotlightRequest = useRef<{ key: string; id: string } | undefined>(undefined);
  const resourceRequest = useRef<{ key: string; id: string } | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<number | "drafts">();
  const [draftCharacterIds, setDraftCharacterIds] = useState<number[]>([]);
  const [pendingNameFocusId, setPendingNameFocusId] = useState<number>();
  /** Entry rows currently expanded for editing, as `${fieldKey}:${index}`. */
  const [openEntries, setOpenEntries] = useState<ReadonlySet<string>>(new Set());
  const [slotDialogKey, setSlotDialogKey] = useState<string>();
  const [itemCatalogue, setItemCatalogue] = useState<Record<string, CharacterItem[]>>({});
  const [viceCatalogue, setViceCatalogue] = useState<CharacterVice[]>([]);
  const [dccFunnel, setDccFunnel] = useState(false);
  const [dccAdvancement, setDccAdvancement] = useState<DccAdvancement>();
  const [instafunnelLevel, setInstafunnelLevel] = useState<1 | 2>();
  const savedSurvivor = useRef<number | undefined>(undefined);
  const [dccLevelOpen, setDccLevelOpen] = useState(false);
  const [dccSheetView, setDccSheetView] = useState(false);
  const [dccCreateMenu, setDccCreateMenu] = useState<"new" | "blank">();
  const [dccStartingOpen, setDccStartingOpen] = useState<"mode" | "manual" | "random" | "instafunnel">();
  const [manualLevel, setManualLevel] = useState<0 | 1 | 2>();
  const [capabilities, setCapabilities] = useState<SystemCapabilities>({});
  const [reserved, setReserved] = useState(new Map<string, string>());
  const [creationDefinition, setCreationDefinition] = useState<ResolvedCreationDefinition | null>(null);
  const [coreHeroCreation, setCoreHeroCreation] = useState<CoreHeroCreation>();
  const [coreBuildOpen, setCoreBuildOpen] = useState<"entry" | "roster">();
  const [coreAdvancements, setCoreAdvancements] = useState<CoreAdvancementGrant[]>([]);
  const [advancementOpen, setAdvancementOpen] = useState(false);
  const [milestone, setMilestone] = useState<CoreMilestone>("turning-point");
  const [milestoneLabel, setMilestoneLabel] = useState("");
  /** The character the builder is open on, which is never the one the sheet is editing. */
  const [buildingId, setBuildingId] = useState<number>();
  const [portraitPickerId, setPortraitPickerId] = useState<number>();
  const [crewRollId, setCrewRollId] = useState<number>();
  const [editingSlot, setEditingSlot] = useState<{ listKey: string; index: number }>();
  /**
   * The room pane's entrance animation forms a stacking context for its duration,
   * which would trap this fixed scrim beneath the rail. Rendering into the themed
   * workspace sidesteps it even while that animation is still running.
   */
  const [portalHost] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : (document.querySelector<HTMLElement>("main.workspace") ?? document.body)
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The sheet covers the room's log, so a roll made from it reports back here.
  const [checkStat, setCheckStat] = useState<DccCheck>();
  const [rolled, setRolled] = useState("");
  const [rulesMarkdown, setRulesMarkdown] = useState("");
  const [requestedRulesRoom, setRequestedRulesRoom] = useState<number>();
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState("");
  const [folioEdits, setFolioEdits] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setFolioEdits(new Set()), [selectedId]);
  const [editingMaximumSectionId, setEditingMaximumSectionId] = useState<string>();
  const firstMaximumInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const autosaveTimerRef = useRef<number | undefined>(undefined);
  const pendingDraftRef = useRef<
    | {
        character: Character;
        name: string;
        sheet: Record<string, unknown>;
        promise: Promise<boolean>;
      }
    | undefined
  >(undefined);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSaveCountRef = useRef(0);
  const unsavedChangesRef = useRef(false);
  const editVersionRef = useRef(0);
  const selectedIdRef = useRef<number | undefined>(undefined);
  const loadGenerationRef = useRef(0);
  const foregroundLoadsRef = useRef(0);
  const draftSourceRef = useRef<Character | undefined>(undefined);
  const acknowledgedDraftsRef = useRef(new WeakMap<Character, CharacterDraft>());
  const lastSaveRef = useRef<{ source: Character; draft: CharacterDraft; saved: Character } | undefined>(undefined);

  const selected = characters.find((character) => character.id === selectedId);
  const pendingRoulette = roulettePending.find(({ characterId }) => characterId === selectedId);
  const definition = selected?.sheetDefinition ?? roomDefinition;
  const playFields = definition?.layout?.kind === "rails" ? definition.layout.playFields : undefined;
  const guide = useMemo(
    () => (creationDefinition ? resolvePacketGuide(creationDefinition, system) : undefined),
    [creationDefinition, system]
  );
  const portraits = capabilities.portraits ? { ...capabilities.portraits, system } : guide;
  const reservation = capabilities.classReservation;
  useEffect(() => {
    let cancelled = false;
    setReserved(new Map());
    if (!selected?.id || !reservation || reservation.exclusive === false) return;
    void api<{ occupied: [string, string][] }>("/api/rooms/" + roomId + "/characters?reservedFor=" + selected.id)
      .then((result) => {
        if (!cancelled) setReserved(new Map(result.occupied));
      })
      .catch(() => {
        /* Server checks on save. */
      });
    return () => {
      cancelled = true;
    };
  }, [roomId, selected?.id, reservation, revision]);
  const Invitation = guide ? PacketInvitation : CrewInvitation;
  const crew = useMemo(
    () => system === "boy-problems" && !definition?.layout && creationDefinition && crewSteps(creationDefinition),
    [system, definition?.layout, creationDefinition]
  );
  const [outfitter, setOutfitter] = useState<{ character: number; mode: "buy" | "add" }>();
  const [editingSheet, setEditingSheet] = useState(false);
  const building = characters.find((character) => character.id === buildingId);
  const wizardScope = `tdt:wizard:${accountId}:${roomId}:${system}`;
  const wizardKey = (id: number) => wizardScope + ":character:" + id;
  const canWrite = Boolean(
    selected && selected.id === draftCharacterId && !readOnly && canEditCharacter({ accountId, role }, selected)
  );
  const canEdit = canWrite && (!playFields || editingSheet);
  const pendingAlignment = canWrite && dccAdvancement && Boolean(selected?.sheet.dccPendingAlignment);
  const buildLevel = canWrite && dccAdvancement ? selected?.sheet.dccBuildLevel : undefined;
  const buildingDcc = buildLevel === 0 || buildLevel === 1 || buildLevel === 2;
  const buildClass =
    (buildLevel === 1 || buildLevel === 2) && Number(selected?.sheet.level) < buildLevel && !pendingAlignment;
  // Off in every room whose system does not offer tags, which is most of them.
  const roomTags = useRoomTags(roomId, revision);
  // Rolling is narrower than editing: a character's attacks are their player's,
  // even where the GM may write the sheet.
  const canRoll = Boolean(
    selected && !readOnly && canRollAttack({ accountId, role }, { kind: "character", ...selected })
  );
  const coreRules = system === "outgunned" && (!selected?.ruleContext || selected.ruleContext.profile === "core");
  const coreRoulette = coreRouletteSection(system, selected?.ruleContext?.profile, definition);
  const leftForDead = coreRoulette && sheet["left-for-dead"] === true;
  const sheetClasses = roomDefinition?.sections
    .flatMap((section) => section.fields)
    .find((field) => field.key === "class")?.options;
  const showAlternateCreation = !readOnly && Boolean(roomDefinition) && !coreHeroCreation;
  const coreResources = coreRules && definition ? coreResourceCounts(definition, sheet) : undefined;
  const coreAdvancement = coreRules && coreHeroCreation && coreResources?.adrenaline !== undefined;
  const advancementGrant = coreAdvancements.find(({ characterId }) => characterId === selectedId);
  const spotlightConditions =
    coreRules && definition ? coreConditionFields(definition).filter(({ key }) => sheet[key] === true) : [];
  const canMakeActive = Boolean(
    !readOnly && selected && selected.ownerAccountId === accountId && selected.id !== activeId
  );
  const canClaim = Boolean(!readOnly && selected && selected.ownerAccountId === null && role === "player");
  const canDelete = !readOnly && role === "gm";
  const canMoveToPool = Boolean(!readOnly && selected && role === "gm" && selected.ownerAccountId !== null);
  const hasChanges = Boolean(
    selected && canWrite && (name !== selected.name || JSON.stringify(sheet) !== JSON.stringify(selected.sheet))
  );
  unsavedChangesRef.current = hasChanges;
  selectedIdRef.current = selectedId;

  async function load(preferredId?: number, background = false) {
    // A socket refresh cannot supersede a load that is selecting a newly
    // created, claimed, or explicitly opened character.
    if (background && foregroundLoadsRef.current > 0) return;
    const generation = ++loadGenerationRef.current;
    const editVersion = editVersionRef.current;
    const selectedId = selectedIdRef.current;
    if (!background) foregroundLoadsRef.current += 1;
    try {
      const [result, roulette] = await Promise.all([
        api<CharacterResponse>(`/api/rooms/${roomId}/characters`),
        system === "outgunned" ? api<{ pending: CoreRoulettePending[] }>(`/api/rooms/${roomId}/roulette`) : undefined
      ]);
      if (generation !== loadGenerationRef.current) return;
      // A clean sheet at request time may have been edited (and even saved)
      // before this older snapshot arrives.
      if (
        background &&
        (unsavedChangesRef.current ||
          pendingSaveCountRef.current > 0 ||
          editVersion !== editVersionRef.current ||
          selectedId !== selectedIdRef.current)
      )
        return;
      setCharacters(result.characters);
      setRoulettePending(roulette?.pending ?? []);
      setRoomDefinition(result.sheetDefinition);
      setContextChoices(result.ruleContextChoices);
      setEntryCatalogues(result.entryCatalogues ?? {});
      setLinkChoices(result.characterLinkChoices ?? []);
      setNewContext(result.newCharacterContext);
      setNewProfile((current) =>
        result.ruleContextChoices?.profiles.some((profile) => profile.id === current)
          ? current
          : (result.newCharacterContext?.profile ?? "")
      );
      setUnavailable(result.unavailableCharacters ?? []);
      setActiveId(result.activeCharacterId);
      setPartyLabel(result.partyLabel);
      setItemCatalogue(result.itemCatalogue);
      setViceCatalogue(result.viceCatalogue);
      setDccFunnel(Boolean(result.dccFunnel));
      setDccAdvancement(result.dccAdvancement);
      setCapabilities({
        classReservation: result.classReservation,
        portraits: result.portraits,
        nameGenerator: result.nameGenerator
      });
      setCreationDefinition(result.creationDefinition);
      setCoreHeroCreation(result.coreHeroCreation);
      setCoreAdvancements(result.coreAdvancements ?? []);
      setSelectedId((current) => {
        const desired = preferredId ?? current ?? result.activeCharacterId ?? undefined;
        return result.characters.some((character) => character.id === desired) ? desired : result.characters[0]?.id;
      });
    } catch (cause) {
      if (generation === loadGenerationRef.current) throw cause;
    } finally {
      if (!background) foregroundLoadsRef.current -= 1;
    }
  }

  useEffect(() => {
    load(initialCharacterId).catch((cause: Error) => setError(cause.message));
    return () => {
      loadGenerationRef.current += 1;
    };
  }, [roomId, initialCharacterId]);

  useEffect(() => {
    if (revision === 0 || unsavedChangesRef.current || pendingSaveCountRef.current > 0) return;
    load(undefined, true).catch((cause: Error) => setError(cause.message));
  }, [revision]);

  const needsRules = Boolean(
    manualLevel !== undefined || building || coreBuildOpen || pendingAlignment || dccLevelOpen || buildClass
  );
  useEffect(() => {
    if (needsRules) setRequestedRulesRoom(roomId);
  }, [needsRules, roomId]);

  useEffect(() => {
    setRulesMarkdown("");
    setRulesLoading(true);
    if (requestedRulesRoom !== roomId) return;
    let current = true;
    setRulesError("");
    api<string>(`/api/rooms/${roomId}/rules`)
      .then((markdown) => current && setRulesMarkdown(markdown))
      .catch((cause: Error) => current && setRulesError(cause.message))
      .finally(() => current && setRulesLoading(false));
    return () => {
      current = false;
    };
  }, [requestedRulesRoom, roomId]);

  useEffect(() => {
    const previous = draftSourceRef.current;
    draftSourceRef.current = selected;
    setDraftCharacterId(selected?.id);
    if (!selected) {
      setName("");
      setSheet({});
      return;
    }
    if (previous?.id === selected.id) {
      const baseline = acknowledgedDraftsRef.current.get(selected) ?? previous;
      setName((current) => (current === baseline.name ? selected.name : current));
      setSheet((current) => rebaseCharacterDraft(baseline, { name: baseline.name, sheet: current }, selected).sheet);
      return;
    }
    setName(selected.name);
    setSheet(structuredClone(selected.sheet));
    // Never reset: an older refresh may still arrive after this save completes.
    editVersionRef.current += 1;
  }, [selected]);

  useEffect(() => {
    setEditingMaximumSectionId(undefined);
    setEditingSheet(false);
    setAvatarName("");
    setAvatarProfile("");
    setOpenEntries(new Set());
    setSlotDialogKey(undefined);
    setEditingSlot(undefined);
    setSpotlightCondition("");
    setSpotlightStatus(undefined);
    setRouletteStatus(undefined);
    setAdvancementOpen(false);
    setDccLevelOpen(false);
    setDccSheetView(false);
    setMilestoneLabel("");
  }, [roomId, selectedId]);

  useEffect(() => {
    if (editingMaximumSectionId) firstMaximumInputRef.current?.select();
  }, [editingMaximumSectionId]);

  useEffect(() => {
    // Waits for the sheet to adopt the new character, or the re-render collapses the selection.
    if (pendingNameFocusId === undefined || selectedId !== pendingNameFocusId) return;
    if (name !== newCharacterName) return;
    if (crew && !editingSheet) {
      setEditingSheet(true);
      return;
    }
    nameInputRef.current?.select();
    setPendingNameFocusId(undefined);
  }, [pendingNameFocusId, selectedId, name, crew, editingSheet]);

  useEffect(() => {
    window.clearTimeout(autosaveTimerRef.current);
    if (!selected || !canWrite || !hasChanges || !name.trim()) return;
    autosaveTimerRef.current = window.setTimeout(() => {
      void persistSnapshot(selected, name, sheet);
    }, 500);
    return () => window.clearTimeout(autosaveTimerRef.current);
  }, [selectedId, name, sheet, hasChanges]);

  useEffect(
    () => () => {
      window.clearTimeout(autosaveTimerRef.current);
    },
    []
  );

  async function createCharacter(
    rollFunnel = false,
    startingLevel?: 0 | 1 | 2,
    blankClass?: string,
    dccManual?: Record<string, string | number>
  ) {
    if (busy || !(await persistCurrent())) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ character: Character }>(`/api/rooms/${roomId}/characters`, {
        method: "POST",
        body: JSON.stringify({
          name: newCharacterName,
          dccFunnel: rollFunnel || undefined,
          dccBuildLevel: startingLevel,
          dccManual,
          sheet: blankClass ? { class: blankClass, level: blankClass === "zero" ? 0 : 1 } : undefined,
          ruleContext:
            newContext && newProfile
              ? {
                  profile: newProfile,
                  modules: [],
                  resolutions:
                    newProfile === newContext.profile
                      ? newContext.resolutions
                      : (contextChoices?.profiles.find((profile) => profile.id === newProfile)?.mechanics ?? {})
                }
              : undefined
        })
      });
      if (!rollFunnel && startingLevel === undefined)
        setDraftCharacterIds((current) => [...current, result.character.id]);
      if (dccManual) clearWizardDraft(wizardScope + ":manual:" + startingLevel);
      setDccStartingOpen(undefined);
      setManualLevel(undefined);
      setDccCreateMenu(undefined);
      await load(result.character.id);
      // The name is a placeholder, so hand the caret straight to it.
      if (!rollFunnel && startingLevel === undefined) setPendingNameFocusId(result.character.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /**
   * The builder's own door. It is a second way into the same room rather than a
   * replacement for the first, so it starts exactly where New character does —
   * one POST, one placeholder name — and then opens the wizard on what came
   * back. A system that declares no creation never shows this at all.
   */
  async function buildCharacter() {
    if (busy || !creationDefinition || !(await persistCurrent())) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ character: Character }>(`/api/rooms/${roomId}/characters`, {
        method: "POST",
        body: JSON.stringify({ name: newCharacterName, startCreation: true })
      });
      await load(result.character.id);
      setBuildingId(result.character.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function createCoreHero(name: string, choices: CoreHeroChoices) {
    if (!(await persistCurrent())) throw new Error("Save the current Hero before creating another.");
    const { character } = await api<{ character: Character }>(`/api/rooms/${roomId}/characters`, {
      method: "POST",
      body: JSON.stringify({ name, coreHero: choices })
    });
    await load(character.id).catch((cause: Error) => setError(cause.message));
    setCoreBuildOpen(undefined);
  }

  async function grantCoreAdvancement() {
    if (!selected || !milestoneLabel.trim() || busy) return;
    const characterId = selected.id;
    setBusy(true);
    setError("");
    try {
      if (!(await persistCurrent())) return;
      await api(`/api/rooms/${roomId}/characters/${characterId}/advancement/grant`, {
        method: "POST",
        body: JSON.stringify({ milestone, label: milestoneLabel.trim() })
      });
      setMilestoneLabel("");
      await load(characterId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function applyCoreAdvancement(choice: CoreAdvancementChoice) {
    if (!selected || !advancementGrant || !(await persistCurrent()))
      throw new Error("Review the current Hero before applying advancement.");
    const characterId = selected.id;
    const { message } = await api<{ message: ChatMessage }>(
      `/api/rooms/${roomId}/characters/${characterId}/advancement`,
      {
        method: "POST",
        body: JSON.stringify({ grantId: advancementGrant.id, choice })
      }
    );
    onRolled(message);
    setAdvancementOpen(false);
    await load(characterId).catch((cause: Error) => setError(cause.message));
  }

  async function resumeBuild(characterId: number) {
    if (busy || !(await persistCurrent())) return;
    setBuildingId(characterId);
  }

  async function discardBuild(id: number, revision?: string) {
    window.clearTimeout(autosaveTimerRef.current);
    await saveChainRef.current;
    await api(`/api/rooms/${roomId}/characters/${id}/creation`, {
      method: "DELETE",
      body: JSON.stringify({ discard: true, revision })
    });
    clearWizardDraft(wizardKey(id));
    setBuildingId(undefined);
    setDccLevelOpen(false);
    setCharacters((current) => current.filter((character) => character.id !== id));
    await load().catch((cause: Error) => setError(cause.message));
  }

  function discardAction(character?: Character) {
    if (!character || character.ownerAccountId !== accountId || character.link || character.creation?.existingCharacter)
      return undefined;
    return (revision?: string) => discardBuild(character.id, revision);
  }

  const dccExit = useWizardExit({
    scope: selected?.id,
    onKeep: async () => {
      if (!(await persistCurrent())) throw new Error("Save the character before closing the builder.");
      setDccLevelOpen(false);
      setDccSheetView(true);
    },
    onDiscard: discardAction(selected)
  });

  async function changeRuleContext(ruleContext: CharacterRuleContext) {
    if (busy || !selected || !(await persistCurrent())) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/rooms/${roomId}/characters/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ruleContext, expectedRuleContext: selected.ruleContext })
      });
      await load(selected.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function createLinkedCharacter(modeId: string) {
    if (busy || !selected || !(await persistCurrent()) || !avatarName.trim()) return;
    setBusy(true);
    setError("");
    const profile = avatarProfile || newContext?.profile;
    try {
      const result = await api<{ linkedCharacter: Character }>(
        `/api/rooms/${roomId}/characters/${selected.id}/linked-character`,
        {
          method: "POST",
          body: JSON.stringify({
            modeId,
            name: avatarName,
            ruleContext: profile
              ? {
                  profile,
                  modules: [],
                  resolutions:
                    profile === newContext?.profile
                      ? newContext.resolutions
                      : (contextChoices?.profiles.find((choice) => choice.id === profile)?.mechanics ?? {})
                }
              : undefined
          })
        }
      );
      await load(result.linkedCharacter.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function perform(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) {
    if (!selected) return;
    if (method === "DELETE") {
      window.clearTimeout(autosaveTimerRef.current);
      await saveChainRef.current;
    } else if (!(await persistCurrent())) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      if (method === "DELETE") {
        setDraftCharacterIds((current) => current.filter((id) => id !== selected.id));
      }
      await load(method === "DELETE" ? undefined : selected.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function spendResource(field: string, option: string) {
    if (!selected || busy || !canEdit) return;
    const expected = Number(sheet[field]);
    const key = JSON.stringify([roomId, selected.id, field, option, expected]);
    setBusy(true);
    setError("");
    try {
      if (!(await persistCurrent())) return;
      if (resourceRequest.current?.key !== key) resourceRequest.current = { key, id: crypto.randomUUID() };
      await api(`/api/rooms/${roomId}/characters/${selected.id}/spend`, {
        method: "POST",
        body: JSON.stringify({ field, option, expected, requestId: resourceRequest.current.id })
      });
      await load(selected.id);
      resourceRequest.current = undefined;
    } catch (cause) {
      setError((cause as Error).message);
      if (cause instanceof ApiError && cause.status === 409) await load(selected.id);
    } finally {
      setBusy(false);
    }
  }

  async function rollMeterCheck(field: CharacterFieldDefinition) {
    unlockMeterCheckAudio();
    if (busy || !selected) return;
    const characterId = selected.id;
    const context = { accountId, roomId, characterId, fieldKey: field.key };
    setBusy(true);
    setError("");
    try {
      if (!(await persistCurrent())) return;
      const request = pendingMeterChecks.get(context, Number(sheet[field.key]));
      const result = await api<{ message: ChatMessage }>(`/api/rooms/${roomId}/characters/${characterId}/meter-check`, {
        method: "POST",
        body: JSON.stringify(request)
      });
      pendingMeterChecks.clear(context);
      onRolled(result.message);
      // The shared chat owns playback, so the roller hears the sound only once.
      onClose();
    } catch (cause) {
      // A network failure or 5xx may follow a committed roll; only an explicit
      // refusal proves that this request can be replaced with a new action.
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) pendingMeterChecks.clear(context);
      setError((cause as Error).message);
      await load(characterId);
    } finally {
      setBusy(false);
    }
  }

  async function useCoreSpotlight(action: CoreSpotlightAction) {
    const spotlight = coreResources?.spotlight;
    if (busy || !selected || !canEdit || !canRoll || spotlight === undefined) return;
    const characterId = selected.id;
    setBusy(true);
    setError("");
    setSpotlightStatus(undefined);
    try {
      if (!(await persistCurrent())) return;
      const key = JSON.stringify([roomId, characterId, action, spotlight]);
      if (spotlightRequest.current?.key !== key) spotlightRequest.current = { key, id: crypto.randomUUID() };
      const { message } = await api<{ message: ChatMessage }>(
        `/api/rooms/${roomId}/characters/${characterId}/spotlight`,
        {
          method: "POST",
          body: JSON.stringify({ requestId: spotlightRequest.current.id, expectedSpotlight: spotlight, action })
        }
      );
      spotlightRequest.current = undefined;
      onRolled(message);
      setSpotlightStatus({
        section: action.type === "clear-condition" ? "conditions" : "resources",
        text: [message.body, message.detail].filter(Boolean).join(" ")
      });
      setSpotlightCondition("");
      await load(characterId);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) {
        spotlightRequest.current = undefined;
        await load(characterId).catch(() => {});
      }
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function resolveCoreRoulette(action: "rescued" | "left-for-dead") {
    if (!pendingRoulette || busy || readOnly) return;
    setBusy(true);
    setError("");
    try {
      if (!(await persistCurrent())) return;
      const { message } = await api<{ message: ChatMessage }>(
        `/api/rooms/${roomId}/roulette/${pendingRoulette.checkId}`,
        {
          method: "POST",
          body: JSON.stringify({ action })
        }
      );
      onRolled(message);
      setRouletteStatus([message.body, message.detail].filter(Boolean).join(" "));
      await load(pendingRoulette.characterId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function bringHeroBack() {
    if (!selected || !leftForDead || !canEdit || busy) return;
    const characterId = selected.id;
    setBusy(true);
    setError("");
    try {
      if (!(await persistCurrent())) return;
      await api(`/api/rooms/${roomId}/characters/${characterId}/back-from-the-dead`, { method: "POST" });
      await load(characterId);
      setRouletteStatus("Back from the Dead. Record the Hero’s Scar under Experiences.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function setField(key: string, value: unknown) {
    const updates: Record<string, unknown> = { [key]: value };
    if (dccAdvancement && isDccAbility(key))
      updates[key + "Modifier"] = dccAbilityModifier(value, dccAdvancement.modifiers) ?? "";
    if (
      dccAdvancement &&
      key === "luck" &&
      dccInteger(selected?.sheet.startingLuck) === undefined &&
      (dccInteger(sheet.startingLuck) === undefined || sheet.startingLuck === sheet.luck)
    ) {
      updates.startingLuck = dccInteger(selected?.sheet.luck) ?? value;
    }
    setFields(updates);
  }

  function setFields(updates: Record<string, unknown>) {
    if (Object.keys(updates).length === 0) return;
    editVersionRef.current += 1;
    setError("");
    setSheet((current) => ({ ...current, ...updates }));
  }

  function toggleMaximumEditing(section: CharacterSheetDefinition["sections"][number], editing: boolean) {
    if (editing) {
      setEditingMaximumSectionId(section.id);
      return;
    }
    setEditingMaximumSectionId(undefined);
    setFields(
      currentsToBackfill(
        sheet,
        pairedStatRows(section).map(({ currentField, maximumField }) => ({
          currentKey: currentField.key,
          maximumKey: maximumField.key
        }))
      )
    );
  }

  function openEntry(fieldKey: string, index: number) {
    setOpenEntries((current) => new Set(current).add(entryHandle(fieldKey, index)));
  }

  function closeEntry(fieldKey: string, index: number) {
    setOpenEntries((current) => {
      const next = new Set(current);
      next.delete(entryHandle(fieldKey, index));
      return next;
    });
  }

  /** Rows shift down when one is removed, so the open set has to shift with them. */
  function forgetEntry(fieldKey: string, index: number) {
    setOpenEntries((current) => {
      const next = new Set<string>();
      for (const handle of current) {
        const position = entryHandlePosition(handle, fieldKey);
        if (position === undefined) next.add(handle);
        else if (position < index) next.add(handle);
        else if (position > index) next.add(entryHandle(fieldKey, position - 1));
      }
      return next;
    });
  }

  function addEntry(field: CharacterSheetDefinition["sections"][number]["fields"][number]) {
    const entries = readEntries(sheet[field.key], Boolean(dccAdvancement) && field.key === "spells");
    setField(field.key, appendEntry(entries));
    openEntry(field.key, entries.length);
  }

  function readVices(value: unknown): CharacterVice[] {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (vice): vice is CharacterVice =>
        Boolean(vice) && typeof vice === "object" && typeof (vice as CharacterVice).name === "string"
    );
  }

  function setVice(fieldKey: string, index: number, vice: CharacterVice) {
    const vices = readVices(sheet[fieldKey]);
    setField(
      fieldKey,
      vices.map((current, position) => (position === index ? vice : current))
    );
  }

  function rollVice(fieldKey: string, index: number) {
    const vice = viceCatalogue[Math.floor(Math.random() * viceCatalogue.length)];
    if (vice) setVice(fieldKey, index, vice);
  }

  function renderVicesField(field: CharacterSheetDefinition["sections"][number]["fields"][number]) {
    const vices = readVices(sheet[field.key]);
    return (
      <div className="character-vices wide-field" role="group" aria-label={field.label} key={field.key}>
        {vices.map((vice, index) => (
          <article className="character-vice" key={index}>
            {canEdit && !vice.name && !vice.custom && (
              <div className="character-vice-picker">
                <select
                  aria-label={`Vice ${index + 1}`}
                  value={viceCatalogue.some((option) => option.name === vice.name) ? vice.name : ""}
                  onChange={(event) => {
                    if (event.target.value === "__custom__") {
                      setVice(field.key, index, { ...vice, custom: true });
                    } else {
                      const selectedVice = viceCatalogue.find((option) => option.name === event.target.value);
                      if (selectedVice) setVice(field.key, index, selectedVice);
                    }
                  }}
                >
                  <option value="" disabled>
                    Select a vice…
                  </option>
                  {viceCatalogue.map((option) => (
                    <option value={option.name} key={option.name}>
                      {option.name}
                    </option>
                  ))}
                  <option value="__custom__">Custom</option>
                </select>
                <button
                  type="button"
                  className="character-vice-roll"
                  aria-label={`Roll vice ${index + 1}`}
                  title="Roll on the vice table"
                  disabled={viceCatalogue.length === 0}
                  onClick={() => rollVice(field.key, index)}
                >
                  <Dices aria-hidden="true" />
                </button>
              </div>
            )}
            <div className="character-vice-heading">
              {vice.custom ? (
                <input
                  value={vice.name}
                  onChange={(event) => setVice(field.key, index, { ...vice, name: event.target.value })}
                  placeholder="Vice name"
                  aria-label={`Vice ${index + 1} name`}
                />
              ) : (
                <strong>{vice.name || "Choose a vice"}</strong>
              )}
              {canEdit && vice.name && !vice.custom && (
                <button
                  type="button"
                  className="character-entry-edit"
                  onClick={() => setVice(field.key, index, { ...vice, custom: true })}
                  aria-label={`Edit ${vice.name}`}
                >
                  <Pencil aria-hidden="true" />
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  className="character-entry-remove"
                  onClick={() =>
                    setField(
                      field.key,
                      vices.filter((_, position) => position !== index)
                    )
                  }
                  aria-label={`Remove ${vice.name || "vice"}`}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              )}
            </div>
            {(vice.name || vice.custom) && (
              <dl>
                <div>
                  <dt>Triggers</dt>
                  <dd>
                    {vice.custom ? (
                      <textarea
                        value={vice.triggers}
                        onChange={(event) => setVice(field.key, index, { ...vice, triggers: event.target.value })}
                        aria-label={`${vice.name || "Vice"} triggers`}
                      />
                    ) : (
                      vice.triggers
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Satisfying</dt>
                  <dd>
                    {vice.custom ? (
                      <textarea
                        value={vice.satisfying}
                        onChange={(event) => setVice(field.key, index, { ...vice, satisfying: event.target.value })}
                        aria-label={`${vice.name || "Vice"} satisfying`}
                      />
                    ) : (
                      vice.satisfying
                    )}
                  </dd>
                </div>
              </dl>
            )}
          </article>
        ))}
        {vices.length === 0 && (
          <p className="character-entries-empty">{canEdit ? "No vices yet." : "None recorded."}</p>
        )}
      </div>
    );
  }

  /**
   * The one place a slot is written. A weapon record belongs to the item that was
   * in the slot, so replacing the text drops the record unless this call carries
   * a new one — otherwise a machete's damage would outlive it and be inherited by
   * whatever was stowed next. The editor submits both together; typing straight
   * into the slot submits none, which clears it.
   */
  function setListItem(key: string, index: number, value: string, weapon?: SlotWeaponDetail) {
    const current = Array.isArray(sheet[key]) ? [...(sheet[key] as unknown[])] : [];
    current[index] = value;
    const records = setSlotWeapon(sheet, key, index, weapon);
    setFields({ [key]: current, [weaponOverrideKey(key)]: records.length ? records : undefined });
  }

  function changeName(value: string) {
    editVersionRef.current += 1;
    setError("");
    setName(value);
  }

  function persistSnapshot(character: Character, nextName: string, nextSheet: Record<string, unknown>) {
    const pending = pendingDraftRef.current;
    if (pending?.character === character && pending.name === nextName && pending.sheet === nextSheet)
      return pending.promise;
    pendingSaveCountRef.current += 1;
    const operation = saveChainRef.current.then(async () => {
      try {
        const draft = { name: nextName, sheet: nextSheet };
        const previousSave = lastSaveRef.current;
        const queued = previousSave?.source === character ? previousSave : undefined;
        const baseline = queued?.saved ?? character;
        const write = queued ? rebaseCharacterDraft(queued.draft, draft, baseline) : draft;
        const result = await api<{ character: Character }>(`/api/rooms/${roomId}/characters/${character.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...write,
            revision: creationDefinition?.packetGuide ? baseline.creationRevision : undefined,
            dccArmorTotalsApplied: write.sheet.dccInventory !== undefined || undefined,
            expectedRuleContext: baseline.ruleContext,
            expectedMeterCounts: definition ? meterCheckCounts(definition, baseline.sheet) : undefined,
            expectedEncounterValues:
              definition &&
              Object.fromEntries(
                concurrentCharacterFields(baseline.sheetDefinition ?? definition, coreRules).map((field) => [
                  field.key,
                  baseline.sheet[field.key] ?? null
                ])
              ),
            expectedSharedFields: baseline.link
              ? Object.fromEntries(baseline.link.sharedFields.map((key) => [key, baseline.sheet[key] ?? null]))
              : undefined
          })
        });
        if (crew) result.character = await syncCrewPortrait(roomId, result.character);
        if (portraits && character.sheet[portraits.field] !== result.character.sheet[portraits.field]) {
          result.character = await syncPacketPortrait(roomId, result.character, portraits);
        }

        lastSaveRef.current = { source: character, draft, saved: result.character };
        acknowledgedDraftsRef.current.set(result.character, draft);
        setCharacters((current) =>
          current.map((item) => {
            if (item.id === result.character.id) return result.character;
            const link = result.character.link;
            if (link && item.id === link.counterpartId)
              return {
                ...item,
                sheet: {
                  ...item.sheet,
                  ...Object.fromEntries(link.sharedFields.map((key) => [key, result.character.sheet[key]]))
                },
                link: item.link ? { ...item.link, sharedRevision: link.sharedRevision } : item.link
              };
            return item;
          })
        );
        return true;
      } catch (cause) {
        setError((cause as Error).message);
        return false;
      } finally {
        pendingSaveCountRef.current -= 1;
        if (pendingDraftRef.current?.promise === operation) pendingDraftRef.current = undefined;
      }
    });
    pendingDraftRef.current = { character, name: nextName, sheet: nextSheet, promise: operation };
    saveChainRef.current = operation.then(() => undefined);
    return operation;
  }

  async function persistCurrent() {
    window.clearTimeout(autosaveTimerRef.current);
    if (!selected || !canWrite) {
      await saveChainRef.current;
      return true;
    }
    if (!name.trim()) {
      setError("Character name is required.");
      return false;
    }
    if (!hasChanges) {
      await saveChainRef.current;
      return true;
    }
    return persistSnapshot(selected, name, sheet);
  }

  async function selectCharacter(characterId: number) {
    if (characterId === selectedId || !(await persistCurrent())) return;
    setSelectedId(characterId);
  }

  async function keepAndClose() {
    if (busy || !(await persistCurrent())) return;
    onClose();
  }

  function renderDccRoll(stat: DccCheck | undefined) {
    if (!stat || !dccAdvancement || !canRoll || buildingDcc || pendingAlignment) return null;
    if (
      thiefSkill(stat) &&
      (!checkProfile(dccAdvancement, sheet).skills || !dccAdvancement.creation.thiefChecks?.[stat])
    )
      return null;
    const base = dccAdvancement.play?.checks.base ?? dccAdvancement.combat?.baseDie ?? 20;
    const config = dccAdvancement.play?.checks;
    const dice =
      "d" +
      base +
      (thiefSkill(stat) || stat === "luck" || stat.endsWith("Save")
        ? ""
        : " or d" + (stat === "initiative" ? (config?.twoHanded ?? 16) : (config?.untrained ?? 10)));
    const label = "Roll " + dccCheckLabel(stat) + " (" + dice + ")";
    return (
      <button
        type="button"
        className="dcc-check-die"
        title={label}
        aria-label={label}
        disabled={busy}
        onClick={() => setCheckStat(stat)}
      >
        <DieIcon sides={base} />
      </button>
    );
  }

  async function openSaveRoll(setup: SaveRollSetup, field: CharacterFieldDefinition) {
    if (busy || !(await persistCurrent())) return;
    const conditionKey = field.roll?.unfavorableWhen;
    if (selected && conditionKey) {
      const condition = definition?.sections
        .flatMap((section) => section.fields)
        .find((entry) => entry.key === conditionKey);
      onRollSave({
        ...setup,
        source: { characterId: selected.id, field: field.key },
        activeCondition: sheet[conditionKey] === true ? (condition?.label ?? conditionKey) : undefined
      });
    } else onRollSave(setup);
  }

  function updatePortrait(updated: Character) {
    setCharacters((current) => current.map((character) => (character.id === updated.id ? updated : character)));
  }

  function portraitRevision(character: Character) {
    const save = lastSaveRef.current;
    return (save?.source === character ? save.saved : character).creationRevision;
  }

  async function uploadPortrait(file?: File) {
    if (!file || !selected || !canEdit) return;
    if (file.size > portraitUploadLimitBytes) {
      setError("Character portraits may be at most 5 MB.");
      return;
    }
    if (!portraitTypes.has(file.type)) {
      setError("Choose a PNG, JPEG, or WebP portrait.");
      return;
    }
    if (!(await persistCurrent())) return;
    const characterId = selected.id;
    setBusy(true);
    setError("");
    try {
      updatePortrait(await uploadCharacterPortrait<Character>(roomId, characterId, file, portraitRevision(selected)));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removePortrait() {
    if (!selected || !canEdit || !selected.portraitUrl || !(await persistCurrent())) return;
    const characterId = selected.id;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ character: Character }>(`/api/rooms/${roomId}/characters/${characterId}/portrait`, {
        method: "DELETE",
        headers: portraitHeaders(portraitRevision(selected))
      });
      setCharacters((current) =>
        current.map((character) => (character.id === result.character.id ? result.character : character))
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestClose() {
    if (busy) return;
    if (canDelete && draftCharacterIds.length) setDeleteTarget("drafts");
    else await keepAndClose();
  }

  async function discardDrafts(confirmation: string) {
    window.clearTimeout(autosaveTimerRef.current);
    await saveChainRef.current;
    setBusy(true);
    setError("");
    const remainingDraftIds: number[] = [];
    let discardError = "";
    for (const characterId of draftCharacterIds) {
      try {
        await api(`/api/rooms/${roomId}/characters/${characterId}`, {
          method: "DELETE",
          body: JSON.stringify({ confirmation })
        });
      } catch (cause) {
        remainingDraftIds.push(characterId);
        discardError ||= (cause as Error).message;
      }
    }
    setDraftCharacterIds(remainingDraftIds);
    setBusy(false);
    if (remainingDraftIds.length > 0) {
      setError(discardError || "The new character could not be discarded.");
      await load().catch(() => undefined);
      return;
    }
    onClose();
  }

  // A player at the table sees their own character first; a GM keeps the full roster.
  const grouped = role === "player" && activeId !== null;
  const roster = groupRoster(characters, accountId, activeId);
  // Collapsing must never hide the sheet the reader is looking at.
  const visibleElsewhere = showAllCharacters
    ? roster.elsewhere
    : roster.elsewhere.filter((character) => character.id === selectedId);
  const compactDcc = dccAdvancement && definition?.layout?.kind === "rails";
  const { sections, fullWidthEntries } = sheetEntryLayout(definition, Boolean(compactDcc), sheet);
  /**
   * The rail arrangement a sheet asked for, resolved to the lookups the render
   * needs. `placed` is everything spoken for elsewhere, so the middle column is
   * whatever is left rather than a list that has to be kept in step.
   */
  const rails = (() => {
    const layout = definition?.layout;
    if (layout?.kind !== "rails") return undefined;
    const left = new Set(layout.left ?? []);
    const feature = new Set(layout.feature ?? []);
    const right = new Set(layout.right?.sections ?? []);
    const header = sections.find((section) => section.id === layout.headerSection);
    return {
      header,
      left,
      feature,
      right,
      lists: new Set(layout.right?.lists ?? []),
      placed: new Set([...left, ...feature, ...right, ...(header ? [header.id] : [])])
    };
  })();
  const folio = definition?.layout?.kind === "folio" ? definition.layout : undefined;
  const crewLayout = crew ? crewSheetLayout(sections, sheet) : undefined;
  const crewIntro = crewLayout?.intro;
  const entranceQuestion =
    crew && crewIntro && crew.styles.find((option) => option.name === sheet.style)?.prose?.trim();
  const outgunnedFolio = folio && system === "outgunned";
  const folioCash =
    outgunnedFolio && folio.aside.includes("resources") && folio.aside.includes("cash")
      ? sections.find(({ id }) => id === "cash")
      : undefined;
  const folioRide = outgunnedFolio ? sections.find(({ id }) => id === "personal-ride") : undefined;
  const folioAside = folio?.aside.filter((id) => id !== folioCash?.id && id !== folioRide?.id) ?? [];
  const folioOverflow = folio
    ? sections.filter(
        (section) =>
          section !== folioRide && ![folio.identity, ...folio.stats, ...folio.main, ...folio.aside].includes(section.id)
      )
    : [];
  if (folioRide) {
    const notesIndex = folioOverflow.findIndex(({ id }) => id === "notes");
    folioOverflow.splice(Math.max(0, notesIndex), 0, folioRide);
  }
  const statSections = sections.filter((section) => !isWideSection(section) && section.layout === "paired-current-max");
  const compactSections = sections.filter(
    (section) => !isWideSection(section) && section.layout !== "paired-current-max"
  );
  const wideSections = sections.filter(isWideSection);

  function renderEntriesField(
    field: CharacterSheetDefinition["sections"][number]["fields"][number],
    editable = canEdit
  ) {
    const entries = readEntries(sheet[field.key], Boolean(dccAdvancement) && field.key === "spells");
    const singular = singularLabel(field.label);
    const setEntries = (next: CharacterEntry[]) => setField(field.key, next);
    const catalogue = entryCatalogues[field.key] ?? [];
    const filterKey = JSON.stringify([roomId, selectedId, field.key, catalogue.length]);
    const filter = (entryFilters[filterKey] ?? "").trim().toLocaleLowerCase();
    const visible = filter
      ? catalogue.filter((option) =>
          (option.title + " " + (option.sourceLabel ?? "")).toLocaleLowerCase().includes(filter)
        )
      : catalogue;

    return (
      <div className="character-entries wide-field" role="group" aria-label={field.label} key={field.key}>
        {field.rulesQuery && renderRuleHelp("entries-" + field.key, field.rulesQuery)}
        {editable && selected && field.entryMarking && Array.isArray(sheet[field.key]) && (
          <EntryMarkPicker
            key={JSON.stringify([selected.id, sheet[field.key]])}
            rule={field.entryMarking}
            entries={sheet[field.key] as unknown[]}
            limit={entryMarkLimit(field.entryMarking, sheet)}
            busy={busy}
            apply={(marked) =>
              void perform(`/api/rooms/${roomId}/characters/${selected.id}/entry-marks`, "POST", {
                field: field.key,
                expected: sheet[field.key],
                marked
              })
            }
          />
        )}
        {editable && catalogue.length > 40 && (
          <input
            type="search"
            aria-label={`Filter ${field.label}`}
            placeholder="Filter by name or source"
            value={entryFilters[filterKey] ?? ""}
            onChange={(event) => setEntryFilters({ ...entryFilters, [filterKey]: event.target.value })}
          />
        )}
        {editable && Boolean(catalogue.length) && (
          <label className="character-entry-picker">
            Add {singular.toLocaleLowerCase()} from rules
            <select
              value=""
              disabled={busy}
              onChange={(event) => {
                const option = visible.find((option) => option.id === event.target.value);
                if (!option) return;
                setEntryFilters({ ...entryFilters, [filterKey]: "" });
                setEntries([...entries, { title: option.title, text: option.text, catalogueId: option.id }]);
                openEntry(field.key, entries.length);
              }}
            >
              <option value="">{visible.length ? "Choose an entry" : "No matching entries"}</option>
              {visible.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.title}
                  {option.sourceLabel ? ` — ${option.sourceLabel}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {entries.map((entry, index) => {
          const name = entryName(entry, index, singular);
          const editing = editable && openEntries.has(entryHandle(field.key, index));
          const sheetSpell = dccAdvancement && field.key === "spells";
          if (!editing) {
            return (
              <article className="character-entry character-entry-locked" key={index}>
                {sheetSpell ? (
                  <DccSheetSpell
                    index={index}
                    key={name}
                    name={name}
                    note={entry.text}
                    characterClass={sheet.class}
                    castControl={
                      selected &&
                      canWrite &&
                      (canRoll || (role === "gm" && selected.ownerAccountId === null)) &&
                      classProfile(dccAdvancement, sheet.class)?.promotion.castingAbility && (
                        <DccSpellCast
                          markdown={rulesMarkdown}
                          requestRules={() => setRequestedRulesRoom(roomId)}
                          catalogue={dccAdvancement.arcaneSpells}
                          name={name}
                          note={entry.text}
                          lost={!!entry.lostForDay}
                          sheet={sheet}
                          modifiers={dccAdvancement.modifiers}
                          endpoint={`/api/rooms/${roomId}/characters/${selected.id}/cast-spell`}
                          onRolled={(message) => {
                            onRolled(message);
                            void keepAndClose();
                          }}
                        />
                      )
                    }
                    lostForDay={entry.lostForDay}
                    onLostChange={
                      canWrite && !busy
                        ? (lostForDay) => setEntries(updateEntry(entries, index, { lostForDay }))
                        : undefined
                    }
                    markdown={rulesMarkdown}
                    loading={rulesLoading}
                    requestRules={() => setRequestedRulesRoom(roomId)}
                  />
                ) : (
                  <strong>{name}</strong>
                )}
                {editable && (
                  <button
                    type="button"
                    className="character-entry-edit"
                    onClick={() => openEntry(field.key, index)}
                    aria-label={`Edit ${name}`}
                    title={`Edit ${singular.toLocaleLowerCase()}`}
                  >
                    <Pencil aria-hidden="true" />
                  </button>
                )}
                {!sheetSpell && entry.text.trim() && <p>{entry.text}</p>}
              </article>
            );
          }
          return (
            <article className="character-entry" key={index}>
              <input
                className="character-entry-title"
                value={entry.title}
                onChange={(event) => setEntries(updateEntry(entries, index, { title: event.target.value }))}
                placeholder={`${singular} name`}
                aria-label={`${singular} ${index + 1} name`}
              />
              <div className="character-entry-actions">
                <button
                  type="button"
                  className="character-entry-confirm"
                  onClick={() => closeEntry(field.key, index)}
                  aria-label={`Save ${name}`}
                  title="Done"
                >
                  <Check aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="character-entry-remove"
                  onClick={() => {
                    setEntries(removeEntry(entries, index));
                    forgetEntry(field.key, index);
                  }}
                  aria-label={`Remove ${name}`}
                  title="Remove"
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </div>
              <textarea
                value={entry.text}
                onChange={(event) => setEntries(updateEntry(entries, index, { text: event.target.value }))}
                placeholder="What it does"
                aria-label={`${name} rules text`}
              />
            </article>
          );
        })}
        {entries.length === 0 && (
          <p className="character-entries-empty">
            {canEdit ? `No ${field.label.toLocaleLowerCase()} yet.` : "None recorded."}
          </p>
        )}
      </div>
    );
  }

  /** The book icon and its popover, shared by rule-backed sections and slot lists. */
  function renderRuleHelp(id: string, query: string, body?: import("react").ReactNode) {
    const power = dccAdvancement ? dccAdvancement.play?.powers.find((entry) => id === `field-${entry.key}`) : undefined;
    const heading = power?.heading ?? query;
    return (
      <RuleBook
        key={`${selectedId}-${id}`}
        label={query}
        sheet
        onPreview={body == null ? () => setRequestedRulesRoom(roomId) : undefined}
        link={
          body == null
            ? () => {
                const anchor = findRuleAnchorId(rulesMarkdown, heading);
                return anchor ? rulesAnchorPath(system, roomId, anchor) : undefined;
              }
            : undefined
        }
      >
        {body ?? (
          <SheetRuleText
            heading={heading}
            power={power}
            markdown={rulesMarkdown}
            loading={rulesLoading}
            error={rulesError}
            prefix={`character-rule-${id}`}
          />
        )}
      </RuleBook>
    );
  }

  function renderEditToggle(key: string, label: string, allowed = Boolean(folio && canEdit)) {
    if (!allowed) return null;
    const editing = folioEdits.has(key);
    return (
      <button
        type="button"
        className="folio-edit-toggle"
        aria-pressed={editing}
        aria-label={editing ? `Finish editing ${label}` : `Edit ${label}`}
        title={editing ? `Finish editing ${label}` : `Edit ${label}`}
        onClick={() => {
          setFolioEdits((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          });
        }}
      >
        {editing ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />}
      </button>
    );
  }

  function renderSection(section: CharacterSheetDefinition["sections"][number]) {
    if (system === "outgunned" && section.id === "personal-ride") {
      const editing = canEdit && (!folio || folioEdits.has(`section:${section.id}`));
      return (
        <PersonalRideSection
          key={`${selectedId}:${section.id}`}
          section={section}
          sheet={sheet}
          onChange={editing ? setField : undefined}
          editControl={renderEditToggle(`section:${section.id}`, section.label)}
          rulesHelp={renderRuleHelp}
        />
      );
    }
    if (section === coreRoulette && leftForDead) {
      return <LeftForDead key={section.id} busy={busy} onReturn={canEdit ? bringHeroBack : undefined} />;
    }
    const dccScores = dccAdvancement && section.id === "abilities";
    const fields = visibleRouletteFields(section, coreRoulette).filter((field) => {
      if (!characterFieldApplies(system, field.key, sheet)) return false;
      if (crew && (field.key === "pronouns" || field.key === "sketch")) return false;
      if (dccAdvancement && (field.key === "title" || field.key === "birthAugurModifier")) return false;
      return (
        !dccScores || (field.key !== "startingLuck" && !isDccAbility(field.key) && !isDccAbilityModifier(field.key))
      );
    });
    const notesSection = Boolean(
      dccAdvancement && section.id === "notes" && fields.some((field) => field.key === "characterNotes")
    );
    const hideResourceTitle =
      outgunnedFolio &&
      section.id === "resources" &&
      fields.some(({ key }) => key === "spotlight") &&
      fields.some(({ key }) => key === "adrenaline");
    const hideHeader = section === rails?.header || section.hideHeader || hideResourceTitle;
    const sharedStatsEdit = outgunnedFolio && folio.stats.includes(section.id);
    const headingAttribute =
      sharedStatsEdit &&
      !hideHeader &&
      fields.find((field) => field.key === section.id && field.kind === "number" && field.meter?.shape === "diamond");
    const cylinderRulesField =
      section.hideHeader &&
      fields.length === 1 &&
      fields[0].kind === "number" &&
      fields[0].meter?.presentation === "cylinder"
        ? fields[0]
        : undefined;
    const identitySection = folio?.identity === section.id;
    const possessions = Boolean(dccAdvancement && section.id === "gear");
    const gear =
      possessions && dccAdvancement?.inventory
        ? readGear(sheet, itemCatalogue.equipment ?? [], dccAdvancement)
        : undefined;
    const sectionEditing = !folio || folioEdits.has(sharedStatsEdit ? "stats" : `section:${section.id}`);
    const sectionCanEdit = canEdit && sectionEditing;
    const recovery = section.recovery && fullRecoveryChanges(section.recovery, sheet);
    const advancement = section.advancement;
    const markedRatings = advancement?.ratings.filter((key) => sheet[key + advancement.markSuffix] === true) ?? [];
    const editingMaxima = editingMaximumSectionId === section.id;
    const entriesField = section.fields.find((field) => field.kind === "entries" || field.kind === "vices");

    function renderMeter(field: CharacterFieldDefinition, editing: boolean, query = rulesQueryForField(field)) {
      const meter = field.meter!;
      return (
        <SheetMeter
          key={`${selectedId}:${field.key}`}
          soundUrl={
            meter.spinSound ? `/api/rooms/${roomId}/system-sounds/${encodeURIComponent(meter.spinSound)}` : undefined
          }
          cylinderControls={
            meter.presentation === "cylinder" && (
              <>
                {field === cylinderRulesField && renderRuleHelp(section.id, query ?? rulesQueryForSection(section))}
                {renderEditToggle(`section:${section.id}`, section.label)}
              </>
            )
          }
          field={field}
          id={`character-field-${section.id}-${field.key}`}
          value={sheet[field.key]}
          capacityValue={meterCapacityValue(field, definition, sheet)}
          editing={editing}
          canEdit={canEdit && !busy}
          onCheck={
            !readOnly &&
            meter.check &&
            !(coreRules && field.key === "lethalBullets" && (pendingRoulette || sheet["left-for-dead"] === true))
              ? () => rollMeterCheck(field)
              : undefined
          }
          onChange={(value) => setField(field.key, value)}
        />
      );
    }

    return (
      <fieldset
        className={`character-rule-fieldset${section.layout === "meters" ? " character-meter-section" : ""}`}
        aria-label={hideHeader || headingAttribute ? section.label : undefined}
        data-section={section.id}
        key={section.id}
      >
        {headingAttribute ? (
          <div className="folio-attribute-heading">
            <span>{section.label}</span>
            <div className="folio-section-tools">
              {renderRuleHelp(
                `field-${headingAttribute.key}`,
                rulesQueryForField(headingAttribute) ?? rulesQueryForSection(section)
              )}
              {renderMeter(headingAttribute, sectionCanEdit)}
            </div>
          </div>
        ) : (
          !hideHeader && (
            <legend>
              <span className="character-legend-title">
                <span>{section.label}</span>
                {entriesField && sectionCanEdit && (
                  <button
                    type="button"
                    className="character-legend-add"
                    onClick={() =>
                      entriesField.kind === "vices"
                        ? setField(entriesField.key, [
                            ...readVices(sheet[entriesField.key]),
                            { name: "", triggers: "", satisfying: "" }
                          ])
                        : addEntry(entriesField)
                    }
                    aria-label={`Add ${singularLabel(entriesField.label).toLocaleLowerCase()}`}
                    title={`Add ${singularLabel(entriesField.label).toLocaleLowerCase()}`}
                  >
                    <Plus aria-hidden="true" />
                  </button>
                )}
              </span>
              <span className="folio-section-tools">
                {notesSection
                  ? renderEditToggle("field:characterNotes", "notes", canWrite && !editingSheet)
                  : (!hasFieldRules(section) || (crew && section.id === "personality")) &&
                    renderRuleHelp(section.id, rulesQueryForSection(section))}
                {possessions && selected && canWrite && !buildingDcc && !pendingAlignment && (
                  <button
                    type="button"
                    className="character-legend-add"
                    aria-label="Add possessions"
                    title="Add possessions"
                    disabled={busy}
                    onClick={async () => {
                      if (await persistCurrent()) setOutfitter({ character: selected.id, mode: "add" });
                    }}
                  >
                    <Plus aria-hidden="true" />
                  </button>
                )}
                {possessions && renderEditToggle("section:gear", section.label, canWrite && !editingSheet)}
                {!possessions &&
                  !notesSection &&
                  !sharedStatsEdit &&
                  !section.fields.every((field) => field.meter?.clickable) &&
                  renderEditToggle(`section:${section.id}`, section.label)}
              </span>
            </legend>
          )
        )}
        {dccScores && (
          <DccAbilityTable
            renderRoll={renderDccRoll}
            roomId={roomId}
            order={dccAdvancement?.creation.abilityOrder}
            modifiers={dccAdvancement?.modifiers}
            sheet={sheet}
            onChange={sectionCanEdit ? setField : undefined}
            onAdjustLuck={
              canWrite && !busy
                ? (luck, startingLuck) =>
                    setFields({
                      luck,
                      startingLuck,
                      luckModifier: dccAbilityModifier(luck, dccAdvancement.modifiers) ?? ""
                    })
                : undefined
            }
          />
        )}
        {section.layout === "paired-current-max" ? (
          <div className="character-stat-table">
            <div className="character-stat-header">
              <span aria-hidden="true" />
              <span aria-hidden="true">Current</span>
              <span className="character-stat-max-header">
                <span aria-hidden="true">Max</span>
                {canEdit && (
                  <button
                    type="button"
                    className="character-stat-max-toggle"
                    aria-pressed={editingMaxima}
                    aria-label={
                      editingMaxima ? `Finish editing ${section.label} maximums` : `Edit ${section.label} maximums`
                    }
                    title={editingMaxima ? "Done editing maximums" : "Edit maximums"}
                    onClick={() => toggleMaximumEditing(section, !editingMaxima)}
                  >
                    {editingMaxima ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />}
                  </button>
                )}
              </span>
            </div>
            {pairedStatRows(section).map(({ label, currentField, maximumField }, rowIndex) => {
              const saveSetup = saveSetupForField(currentField, sheet[currentField.key]);
              return (
                <div className="character-stat-row" role="group" aria-label={label} key={currentField.key}>
                  <span className="character-stat-name">
                    <span>{label}</span>
                    {!readOnly && currentField.roll && (
                      <button
                        type="button"
                        className="character-stat-roll"
                        aria-label={
                          saveSetup
                            ? `Roll ${saveSetup.label} save at target ${saveSetup.target}`
                            : `Roll ${currentField.roll.label} save`
                        }
                        title={
                          saveSetup
                            ? `Roll ${saveSetup.label} save (target ${saveSetup.target})`
                            : `Enter a target from 1 to 20 to roll a ${currentField.roll.label} save`
                        }
                        disabled={!saveSetup || busy}
                        onClick={() => saveSetup && void openSaveRoll(saveSetup, currentField)}
                      >
                        <Dices aria-hidden="true" />
                      </button>
                    )}
                  </span>
                  <div className="character-stat-values">
                    <input
                      type="number"
                      aria-label={`${label} current`}
                      value={String(sheet[currentField.key] ?? "")}
                      onChange={(event) =>
                        setField(currentField.key, event.target.value === "" ? "" : Number(event.target.value))
                      }
                      disabled={!canEdit}
                    />
                    <input
                      type="number"
                      className="character-stat-max"
                      aria-label={`${label} maximum`}
                      value={String(sheet[maximumField.key] ?? "")}
                      onChange={(event) =>
                        setField(maximumField.key, event.target.value === "" ? "" : Number(event.target.value))
                      }
                      disabled={!canEdit}
                      readOnly={!editingMaxima}
                      ref={editingMaxima && rowIndex === 0 ? firstMaximumInputRef : undefined}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="character-sheet-fields">
            {fields.map((field) => {
              if (field === headingAttribute) return null;
              if (field.kind === "entries") return renderEntriesField(field, sectionCanEdit);
              if (field.kind === "vices") return renderVicesField(field);
              const fieldCanEdit =
                (possessions && canWrite && folioEdits.has("section:gear")) ||
                (notesSection &&
                  field.key === "characterNotes" &&
                  canWrite &&
                  folioEdits.has("field:characterNotes")) ||
                (canWrite && playFields?.includes(field.key)) ||
                (canEdit && (sectionEditing || (!identitySection && folioEdits.has(`field:${field.key}`))));
              if (dccAdvancement && field.key === "luckyRoll")
                return <DccLuckySign key={field.key} sheet={sheet} onChange={fieldCanEdit ? setField : undefined} />;
              if (dccAdvancement && !fieldCanEdit && isClassAbility(section.id, field.key, dccAdvancement)) {
                return (
                  <DccClassAbility
                    roll={thiefSkill(field.key) ? renderDccRoll(field.key) : undefined}
                    key={field.key}
                    section={section.id}
                    fieldKey={field.key}
                    label={field.label}
                    value={sheet[field.key]}
                    markdown={rulesMarkdown}
                    loading={rulesLoading}
                    requestRules={() => setRequestedRulesRoom(roomId)}
                  />
                );
              }
              const fieldId = `character-field-${section.id}-${field.key}`;
              const selectedOption = field.options?.find((option) => option.value === sheet[field.key]);
              const clericPower =
                dccAdvancement && dccAdvancement.play?.powers.find((power) => power.key === field.key);
              const fieldQuery =
                selectedOption?.rulesQuery ?? selectedOption?.label ?? clericPower?.name ?? rulesQueryForField(field);
              if (dccAdvancement && section === rails?.header && ["occupation", "level", "xp"].includes(field.key)) {
                const numeric = field.kind === "number";
                const isXp = field.key === "xp";
                const value = String(sheet[field.key] ?? (isXp ? 0 : ""));
                return (
                  <div className="dcc-profile-stat" key={field.key}>
                    <label htmlFor={fieldId}>{field.label}</label>
                    <span
                      className={
                        field.key === "occupation" ? "dcc-profile-value dcc-occupation-with-book" : "dcc-profile-value"
                      }
                    >
                      {fieldCanEdit ? (
                        <input
                          id={fieldId}
                          type={field.kind}
                          value={value}
                          style={numeric ? { width: `${Math.max(value.length, 1) + 0.5}ch` } : undefined}
                          onChange={(event) =>
                            setField(
                              field.key,
                              numeric && event.target.value !== "" ? Number(event.target.value) : event.target.value
                            )
                          }
                        />
                      ) : (
                        <output id={fieldId}>{value || "—"}</output>
                      )}
                      {isXp && !pendingAlignment && !buildingDcc && (
                        <DccXpTarget sheet={sheet} thresholds={dccAdvancement.xp} />
                      )}
                      {field.key === "occupation" && (
                        <DccOccupationHelp
                          occupation={value}
                          descriptions={dccAdvancement.creation.occupationDescriptions}
                        />
                      )}
                    </span>
                    {fieldQuery && renderRuleHelp(`field-${field.key}`, fieldQuery)}
                  </div>
                );
              }
              return (
                <div
                  className={`character-sheet-field ${fieldWidthClass(field.kind)}`}
                  key={field.key}
                  data-crew-field={crew ? field.key : undefined}
                >
                  <span className="character-field-label">
                    {crew && field.key === "style" && Boolean(sheet.style) && (
                      <CrewEmblem style={String(sheet.style)} />
                    )}
                    {!field.meter?.hideLabel && <label htmlFor={fieldId}>{field.label}</label>}
                    {field.key === "occupation" && (
                      <DccOccupationHelp
                        occupation={sheet.occupation}
                        descriptions={dccAdvancement?.creation.occupationDescriptions}
                      />
                    )}
                    {dccAdvancement &&
                      renderDccRoll(field.key === "initiative" ? field.key : dccSaves.find((key) => key === field.key))}
                    {!readOnly && field.roll && (
                      <button
                        type="button"
                        className="character-stat-roll"
                        aria-label={`Roll ${field.roll.label} save`}
                        title={`Roll ${field.roll.label} save`}
                        disabled={!saveSetupForField(field, sheet[field.key]) || busy}
                        onClick={() => {
                          const setup = saveSetupForField(field, sheet[field.key]);
                          if (setup) void openSaveRoll(setup, field);
                        }}
                      >
                        <Dices aria-hidden="true" />
                      </button>
                    )}
                    {section !== crewIntro &&
                      fieldQuery &&
                      field !== cylinderRulesField &&
                      section.layout !== "meters" && (
                        <span className="folio-section-tools">
                          {renderRuleHelp(`field-${field.key}`, fieldQuery)}
                          {!identitySection &&
                            !sharedStatsEdit &&
                            !field.meter?.clickable &&
                            renderEditToggle(`field:${field.key}`, field.label)}
                        </span>
                      )}
                  </span>
                  {field.key === "treasure" &&
                    dccAdvancement &&
                    canWrite &&
                    selected &&
                    !buildingDcc &&
                    !pendingAlignment && (
                      <button
                        type="button"
                        className="secondary-button dcc-treasure-shop"
                        aria-haspopup="dialog"
                        disabled={busy}
                        onClick={async () => {
                          if (await persistCurrent()) setOutfitter({ character: selected.id, mode: "buy" });
                        }}
                      >
                        Shop
                      </button>
                    )}
                  {dccAdvancement && field.key === "treasure" && fieldCanEdit ? (
                    <DccTreasureFields
                      id={fieldId}
                      value={String(sheet.treasure ?? "")}
                      rules={dccAdvancement.creation}
                      onChange={(value) => setField("treasure", value)}
                    />
                  ) : dccAdvancement && field.key === "treasure" ? (
                    <output id={fieldId} className="character-play-value">
                      {displayDccTreasure(sheet.treasure, Object.keys(dccAdvancement.creation.coinValues)) || "\u2014"}
                    </output>
                  ) : dccAdvancement && field.key === "disapprovalRange" && !editingSheet ? (
                    <DccDisapprovalTracker
                      id={fieldId}
                      value={sheet[field.key]}
                      onChange={canWrite && !busy ? (value) => setField(field.key, value) : undefined}
                    />
                  ) : dccAdvancement && field.key === "trainedWeapon" ? (
                    <>
                      <output id={fieldCanEdit ? undefined : fieldId} className="character-play-value">
                        {trainedWeapons(
                          sheet,
                          dccAdvancement?.combat && (dccAdvancement.combat.classWeapons[String(sheet.class)] ?? [])
                        ) || "�"}
                      </output>
                      {fieldCanEdit && (
                        <label>
                          Occupation weapon
                          <input
                            id={fieldId}
                            value={String(sheet.trainedWeapon ?? "")}
                            onChange={(event) => setField("trainedWeapon", event.target.value)}
                          />
                        </label>
                      )}
                      {fieldCanEdit && classProfile(dccAdvancement, sheet.class)?.rows.some((r) => r.divineSpells) && (
                        <label>
                          Deity weapons
                          <input
                            value={String(sheet.weaponTraining ?? "")}
                            onChange={(event) => setField("weaponTraining", event.target.value)}
                          />
                        </label>
                      )}
                    </>
                  ) : dccAdvancement && (field.key === "criticalTable" || field.key === "fumbleDie") ? (
                    <span className="dcc-critical-value">
                      {playFields && !fieldCanEdit ? (
                        <output id={fieldId} className="character-play-value">
                          {String(sheet[field.key] || "—")}
                        </output>
                      ) : (
                        <input
                          id={fieldId}
                          value={String(sheet[field.key] ?? "")}
                          disabled={!fieldCanEdit}
                          onChange={(event) => setField(field.key, event.target.value)}
                        />
                      )}
                      <DccCombatTableBook
                        field={field.key}
                        value={sheet[field.key]}
                        roomId={roomId}
                        markdown={rulesMarkdown}
                      />
                    </span>
                  ) : gear && dccAdvancement && selected && ["equipment", "weapons", "armor"].includes(field.key) ? (
                    <DccGearList
                      key={selected.id + field.key}
                      field={field.key}
                      rows={gear}
                      stock={itemCatalogue.equipment}
                      rules={dccAdvancement}
                      onChange={
                        canWrite && !busy && !pendingAlignment && !buildingDcc
                          ? (rows) => setFields(gearPatch(sheet, gear, rows, dccAdvancement))
                          : undefined
                      }
                      granted={
                        field.key === "armor" && dccAdvancement.combat
                          ? equipmentAttack(dccAdvancement.combat, sheet, gear)
                          : undefined
                      }
                      attack={
                        canRoll && dccAdvancement.combat && !pendingAlignment && !buildingDcc
                          ? (item, grantedRule) => (
                              <DccWeaponAttack
                                grantedRule={grantedRule}
                                item={item}
                                inventory={gear}
                                line={gearLabel(item)}
                                combat={dccAdvancement.combat!}
                                modifiers={dccAdvancement.modifiers}
                                deedDie={dccDeedDie(sheet, dccAdvancement)}
                                dccRound={roundFor(selected.id)}
                                sheet={sheet}
                                items={itemCatalogue.equipment ?? []}
                                room={roomId}
                                character={selected.id}
                                saveSheet={persistCurrent}
                                onThrow={(messages) => {
                                  messages.forEach(onRolled);
                                  onClose();
                                }}
                              />
                            )
                          : undefined
                      }
                    />
                  ) : dccAdvancement &&
                    section.id === "gear" &&
                    ["equipment", "weapons"].includes(field.key) &&
                    !fieldCanEdit ? (
                    <div id={fieldId} className="character-play-value dcc-possession-rules">
                      <DccPossessionRules
                        value={String(sheet[field.key] || "—")}
                        weapons={field.key === "weapons"}
                        backstabWeapons={
                          dccAdvancement.combat?.backstabClasses.includes(String(sheet.class))
                            ? dccAdvancement.combat.backstabWeapons
                            : undefined
                        }
                        attack={
                          field.key === "weapons" && canRoll && selected && dccAdvancement.combat
                            ? (line) => (
                                <DccWeaponAttack
                                  combat={dccAdvancement.combat!}
                                  deedDie={dccDeedDie(sheet, dccAdvancement)}
                                  dccRound={roundFor(selected.id)}
                                  modifiers={dccAdvancement.modifiers}
                                  line={line}
                                  sheet={sheet}
                                  items={itemCatalogue.equipment ?? []}
                                  room={roomId}
                                  character={selected.id}
                                  saveSheet={persistCurrent}
                                  onThrow={(messages) => {
                                    messages.forEach((message) => onRolled(message));
                                    onClose();
                                  }}
                                />
                              )
                            : undefined
                        }
                      />
                    </div>
                  ) : playFields && !fieldCanEdit && !field.meter ? (
                    <output id={fieldId} className="character-play-value">
                      {selectedOption?.label || String(fieldDisplayValue(field, sheet[field.key]) ?? "") || "—"}
                    </output>
                  ) : field.kind === "number" && field.meter ? (
                    renderMeter(field, fieldCanEdit, fieldQuery)
                  ) : field.kind === "checkbox" ? (
                    <input
                      id={fieldId}
                      type="checkbox"
                      checked={sheet[field.key] === true}
                      onChange={(event) => setField(field.key, event.target.checked)}
                      disabled={!fieldCanEdit}
                    />
                  ) : crew &&
                    field.key === "number" &&
                    field.options?.map((option) => option.value).join() === "2,3,4,5" ? (
                    <CrewPersonality
                      compact
                      id={fieldId}
                      value={String(sheet[field.key] ?? "")}
                      onChange={fieldCanEdit && editingSheet ? (value) => setField(field.key, value) : undefined}
                    />
                  ) : field.options && folio && !fieldCanEdit ? (
                    <span id={fieldId} className="character-choice-value">
                      {field.options.find((option) => option.value === sheet[field.key])?.label ||
                        String(sheet[field.key] || "—")}
                    </span>
                  ) : field.options ? (
                    <select
                      id={fieldId}
                      aria-describedby={field.key === "style" && entranceQuestion ? "crew-sheet-entrance" : undefined}
                      value={String(sheet[field.key] ?? "")}
                      onChange={(event) => setField(field.key, event.target.value)}
                      disabled={!fieldCanEdit}
                    >
                      <option value="">Choose {field.label.toLowerCase()}</option>
                      {field.options.map((option) => (
                        <option
                          key={option.value}
                          value={option.value}
                          disabled={field.key === reservation?.field && reserved.has(option.value)}
                        >
                          {option.label}
                          {field.key === reservation?.field && reserved.has(option.value)
                            ? " (" + reserved.get(option.value) + ")"
                            : ""}
                        </option>
                      ))}
                    </select>
                  ) : field.kind === "textarea" ? (
                    <textarea
                      autoFocus={notesSection && field.key === "characterNotes" && !editingSheet}
                      id={fieldId}
                      value={String(sheet[field.key] ?? "")}
                      onChange={(event) => setField(field.key, event.target.value)}
                      disabled={!fieldCanEdit}
                    />
                  ) : (
                    <input
                      id={fieldId}
                      type={field.kind}
                      value={String(fieldDisplayValue(field, sheet[field.key]) ?? "")}
                      onChange={(event) =>
                        setField(
                          field.key,
                          field.kind === "number" && event.target.value !== ""
                            ? Number(event.target.value)
                            : event.target.value
                        )
                      }
                      placeholder={field.placeholder}
                      disabled={!fieldCanEdit}
                    />
                  )}
                  {fieldCanEdit &&
                    field.spendOptions?.map((option) => (
                      <button
                        type="button"
                        className="secondary-button"
                        key={option.label}
                        disabled={busy || !(Number(sheet[field.key]) >= option.cost)}
                        onClick={() => void spendResource(field.key, option.label)}
                      >
                        {option.label} (−{option.cost})
                      </button>
                    ))}
                </div>
              );
            })}
          </div>
        )}
        {!cylinderRulesField && section.layout === "meters" && (
          <div className="character-meter-rules">
            {fields.map((field) => {
              const query = rulesQueryForField(field);
              return query ? <span key={field.key}>{renderRuleHelp(`field-${field.key}`, query)}</span> : null;
            })}
          </div>
        )}
        {!cylinderRulesField && section.hideHeader && section.layout !== "meters" && (
          <div className="character-meter-rules">
            {renderRuleHelp(section.id, rulesQueryForSection(section))}
            {!section.fields.some((field) => field.meter?.presentation === "cylinder") &&
              renderEditToggle(`section:${section.id}`, section.label)}
          </div>
        )}
        {canEdit &&
          selected &&
          section.recovery?.partial?.options
            .map((option) => recoveryOption(section.recovery!, option, sheet))
            .map(
              (choice) =>
                choice && (
                  <RecoveryOption
                    key={JSON.stringify([selected.id, choice.usedField, sheet[choice.usedField]])}
                    choice={choice}
                    disabled={busy || sheet[choice.usedField] === true}
                    conditions={
                      choice.clearOne
                        ? (definition?.sections.flatMap((s) => s.fields) ?? []).filter(
                            (f) => section.recovery!.clear.includes(f.key) && sheet[f.key] === true
                          )
                        : []
                    }
                    onApply={(bonuses, condition) =>
                      void perform(`/api/rooms/${roomId}/characters/${selected.id}/recovery`, "POST", {
                        section: section.id,
                        option: choice.usedField,
                        bonuses,
                        condition,
                        requestId: crypto.randomUUID(),
                        lastReport: String(sheet[section.recovery!.partial!.reportField] ?? "")
                      })
                    }
                  />
                )
            )}
        {section.recovery && canEdit && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !recovery || !Object.keys(recovery).length}
            onClick={() => recovery && setFields(recovery)}
          >
            {section.recovery.label}
          </button>
        )}
        {advancement && canEdit && selected && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !markedRatings.length}
            onClick={() =>
              void perform(`/api/rooms/${roomId}/characters/${selected.id}/advancement`, "POST", {
                section: section.id,
                lastReport: String(sheet[advancement.reportField] ?? ""),
                ratings: Object.fromEntries(markedRatings.map((key) => [key, Number(sheet[key] ?? 0)]))
              })
            }
          >
            {advancement.label} ({markedRatings.length})
          </button>
        )}
        {section.id === "resources" && canEdit && canRoll && coreResources?.spotlight !== undefined && (
          <div className="character-spotlight-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={busy || coreResources.spotlight === 0}
              onClick={() => void useCoreSpotlight({ type: "extreme" })}
            >
              Spend Spotlight for Extreme Success
            </button>
            {coreResources.adrenaline === 6 &&
              selected?.ruleContext?.resolutions["recovery-resource"] !== "power" &&
              selected?.ruleContext?.resolutions["recovery-resource"] !== "luck" && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy || coreResources.spotlight === 3}
                  onClick={() => void useCoreSpotlight({ type: "exchange" })}
                >
                  Exchange 6 Adrenaline for 1 Spotlight
                </button>
              )}
          </div>
        )}
        {section.id === "conditions" &&
          canEdit &&
          canRoll &&
          Boolean(coreResources?.spotlight) &&
          spotlightConditions.length > 0 && (
            <div className="character-spotlight-actions">
              <label>
                Condition to clear with Spotlight
                <select
                  value={spotlightCondition}
                  onChange={(event) => setSpotlightCondition(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Choose a Condition</option>
                  {spotlightConditions.map(({ key, label }) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="secondary-button"
                type="button"
                disabled={busy || !spotlightConditions.some(({ key }) => key === spotlightCondition)}
                onClick={() => void useCoreSpotlight({ type: "clear-condition", key: spotlightCondition })}
              >
                Spend Spotlight to clear Condition
              </button>
            </div>
          )}
        {spotlightStatus?.section === section.id && <p role="status">{spotlightStatus.text}</p>}
        {section.id === "roulette" && pendingRoulette && (
          <>
            <p role="status">Death Roulette failed. Awaiting rescue or the Director’s decision.</p>
            {!pendingRoulette.rescuerName && (
              <p>Another active Core Hero can spend 1 Spotlight to rescue this Hero from the failed roll in chat.</p>
            )}
            {!readOnly && (
              <div className="character-spotlight-actions">
                {pendingRoulette.rescuerName && (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={busy}
                    onClick={() => void resolveCoreRoulette("rescued")}
                  >
                    Save with {pendingRoulette.rescuerName}’s Spotlight
                  </button>
                )}
                {role === "gm" && (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={busy}
                    onClick={() => void resolveCoreRoulette("left-for-dead")}
                  >
                    Resolve as Left for Dead
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {section.id === "roulette" && rouletteStatus && <p role="status">{rouletteStatus}</p>}
        {section.id === "experiences" &&
          coreAdvancement &&
          !readOnly &&
          (advancementGrant ? (
            <div className="character-spotlight-actions">
              <span>
                {CORE_MILESTONE_LABELS[advancementGrant.milestone]} · {advancementGrant.label}
              </span>
              {canEdit && canRoll && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy}
                  onClick={() => setAdvancementOpen(true)}
                >
                  Apply Core milestone
                </button>
              )}
            </div>
          ) : (
            role === "gm" && (
              <div className="character-spotlight-actions">
                <label>
                  Core milestone
                  <select value={milestone} onChange={(event) => setMilestone(event.target.value as CoreMilestone)}>
                    {CORE_MILESTONES.map((kind) => (
                      <option key={kind} value={kind}>
                        {CORE_MILESTONE_LABELS[kind]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Milestone title
                  <input
                    maxLength={120}
                    value={milestoneLabel}
                    onChange={(event) => setMilestoneLabel(event.target.value)}
                  />
                </label>
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy || !milestoneLabel.trim()}
                  onClick={() => void grantCoreAdvancement()}
                >
                  Authorize milestone
                </button>
              </div>
            )
          ))}
      </fieldset>
    );
  }

  function renderIndexRow(character: Character) {
    return (
      <button
        type="button"
        className={character.id === selectedId ? "selected" : ""}
        key={character.id}
        onClick={() => void selectCharacter(character.id)}
      >
        <span>
          {character.name} <em>({character.ownerUsername ?? "unclaimed"})</em>
        </span>
        {character.id === activeId && <small>Active</small>}
        {character.creation && <small>Being built</small>}
      </button>
    );
  }

  function slotValue(list: CharacterSheetDefinition["lists"][number], index: number) {
    const stored = Array.isArray(sheet[list.key]) ? (sheet[list.key] as unknown[])[index] : "";
    return String(stored ?? "");
  }

  async function openCrewRoll() {
    if (!selected || !crew || !canRoll || busy) return;
    setBusy(true);
    try {
      if (await persistCurrent()) setCrewRollId(selected.id);
    } finally {
      setBusy(false);
    }
  }

  /** Rolls one slot's weapon, reporting the result where the sheet can show it. */
  async function rollSlotWeapon(name: string, held: ItemClassification) {
    if (!selected) return;
    setError("");
    try {
      const message = await rollWeapon(roomId, selected.name, {
        name,
        damage: held.damage!,
        traits: held.traits
      });
      setRolled(message.body);
      onRolled(message);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  function renderSlotInput(list: CharacterSheetDefinition["lists"][number], slot: string, index: number) {
    const stock = characterItemsForSlot(itemCatalogue[list.key] ?? [], list, index);
    const value = slotValue(list, index);
    const held = value.trim()
      ? slotClassification(value, sheet, list, index, itemCatalogue[list.key] ?? [])
      : undefined;
    return (
      <div
        className={`character-slot ${index > 0 && list.groupStarts?.includes(index) ? "character-list-group-start" : ""}`}
        key={`${list.key}-${slot}`}
      >
        <label>
          <span>{slot}</span>
          <input
            value={value}
            onChange={(event) => setListItem(list.key, index, event.target.value)}
            disabled={!canEdit}
          />
        </label>
        {held && (
          <WeaponMark
            held={held}
            name={splitItemLabel(value).name || value}
            traits={traits}
            onRoll={
              canRoll && rollableDamage(held)
                ? () => void rollSlotWeapon(splitItemLabel(value).name || value, held)
                : undefined
            }
          />
        )}
        {canEdit && (
          <button
            type="button"
            className="character-slot-edit"
            aria-label={`Choose an item for ${slot}`}
            title="Choose an item"
            onClick={() => setEditingSlot({ listKey: list.key, index })}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  function renderSlotEditor(list: CharacterSheetDefinition["lists"][number]) {
    if (editingSlot?.listKey !== list.key) return null;
    const stock = characterItemsForSlot(itemCatalogue[list.key] ?? [], list, editingSlot.index);
    return (
      <CharacterItemEditor
        // Keyed by slot so picking a second pencil starts that slot's editor
        // fresh instead of carrying the first slot's typed value across.
        key={`${list.key}-${editingSlot.index}`}
        slotName={list.slots[editingSlot.index] ?? `Slot ${editingSlot.index + 1}`}
        items={stock}
        current={slotValue(list, editingSlot.index)}
        currentWeapon={slotWeapon(sheet, list.key, editingSlot.index)}
        coreCombatAmmo={coreRules && (list.key === "inventory" || list.key === "storage")}
        weaponCategories={list.weaponCategories}
        weaponRange={list.weaponRange}
        traitSuggestions={weaponTraitSuggestions(itemCatalogue[list.key] ?? [])}
        onCancel={() => setEditingSlot(undefined)}
        onSubmit={(value, weapon) => {
          setListItem(list.key, editingSlot.index, value, weapon);
          setEditingSlot(undefined);
        }}
      />
    );
  }

  function renderList(list: CharacterSheetDefinition["lists"][number]) {
    if (crewLayout && list.key === "gear") {
      const items = itemCatalogue[list.key] ?? [];
      return (
        <CrewGear
          key={selected?.id}
          list={list}
          items={items}
          sheet={sheet}
          canEdit={canEdit}
          update={setFields}
          help={renderRuleHelp("list-gear", rulesQueryForList(list))}
          mark={(index) => {
            const value = slotValue(list, index);
            const held = slotClassification(value, sheet, list, index, items);
            const { name, spec } = splitItemLabel(value);
            return (
              <WeaponMark
                held={held}
                name={name || value}
                traits={traits}
                hideTrait={Boolean(held.traits?.[0] && spec.toLowerCase().includes(held.traits[0].toLowerCase()))}
                onRoll={canRoll && rollableDamage(held) ? () => void rollSlotWeapon(name || value, held) : undefined}
              />
            );
          }}
        >
          <WeaponSelector sheet={sheet} list={list} canEdit={canEdit} onChange={setField} />
        </CrewGear>
      );
    }
    const filled = list.slots.flatMap((slot, index) => (slotValue(list, index).trim() ? [{ slot, index }] : []));
    return (
      <fieldset className="character-rule-fieldset folio-list" data-list={list.key} key={list.key}>
        <legend>
          <span className="character-legend-title">
            <span>{list.label}</span>
            {!folio && list.editInDialog && canEdit && (
              <button
                type="button"
                className="character-legend-add"
                onClick={() => setSlotDialogKey(list.key)}
                aria-label={`Edit ${list.label.toLocaleLowerCase()}`}
                title={`Edit ${list.label.toLocaleLowerCase()}`}
              >
                <Pencil aria-hidden="true" />
              </button>
            )}
          </span>
          <span className="folio-section-tools">
            {renderRuleHelp(`list-${list.key}`, rulesQueryForList(list))}
            {folio && list.editInDialog && canEdit && (
              <button
                type="button"
                className="folio-edit-toggle"
                aria-label={`Edit ${list.label.toLocaleLowerCase()}`}
                title={`Edit ${list.label.toLocaleLowerCase()}`}
                onClick={() => setSlotDialogKey(list.key)}
              >
                <Pencil aria-hidden="true" />
              </button>
            )}
          </span>
        </legend>
        {list.editInDialog ? (
          filled.length > 0 ? (
            <ul className="character-slot-summary">
              {filled.map(({ slot, index }) => (
                <li key={`${list.key}-${slot}`}>
                  <span>{slot}</span>
                  <strong>{slotValue(list, index)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="character-entries-empty">
              {canEdit ? `No ${list.label.toLocaleLowerCase()} filled.` : "None recorded."}
            </p>
          )
        ) : (
          <>
            <div className="character-list">{list.slots.map((slot, index) => renderSlotInput(list, slot, index))}</div>
            {renderSlotEditor(list)}
            {/* What is actually in hand, drawn from the slots above it. */}
            {list === definition?.lists[0] && (
              <WeaponSelector sheet={sheet} list={list} canEdit={canEdit} onChange={setField} />
            )}
          </>
        )}
      </fieldset>
    );
  }

  function renderSlotDialog() {
    const list = definition?.lists.find((candidate) => candidate.key === slotDialogKey);
    if (!list) return null;
    const slots = list.slots.map((slot, index) => renderSlotInput(list, slot, index));
    const splitGear = system === "outgunned" && list.key === "inventory" && slots.length === 16;
    return (
      <div
        ref={slotEscapeRef}
        className="modal-scrim character-slot-scrim"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setSlotDialogKey(undefined);
        }}
      >
        <section className="modal character-slot-modal" role="dialog" aria-modal="true" aria-label={list.label}>
          <header>
            <p className="eyebrow">{selected?.name}</p>
            <h2>{list.label}</h2>
            <button type="button" onClick={() => setSlotDialogKey(undefined)} aria-label="Close">
              <X />
            </button>
          </header>
          <div className="character-slot-body">
            <div className="character-list">
              {splitGear ? (
                <>
                  <div className="character-slot-column">{slots.slice(0, 8)}</div>
                  <div className="character-slot-column">{slots.slice(8)}</div>
                </>
              ) : (
                slots
              )}
            </div>
            {renderSlotEditor(list)}
          </div>
          <footer>
            <button type="button" className="primary-button" onClick={() => setSlotDialogKey(undefined)}>
              Done
            </button>
          </footer>
        </section>
      </div>
    );
  }

  const closeSheetButton = (
    <button
      type="button"
      className="character-sheet-close"
      aria-label="Close"
      disabled={busy}
      onClick={() => void keepAndClose()}
    >
      <X size={18} aria-hidden="true" />
    </button>
  );

  function renderProfile() {
    if (!selected) return null;
    const twin = portraits && mirrored(portraits, sheet[portraits.field]);
    const photo = (!twin || selected.portraitFilename?.startsWith("tdt-twin-")) && selected.portraitUrl;
    const pickPortrait = async () => {
      if (await persistCurrent()) setPortraitPickerId(selected.id);
    };
    const pickerLabel = twin ? (portraits?.mirrorLabel ?? "Mirror a portrait") : "Change portrait";
    const titleParts = dccAdvancement && dccNameParts(sheet);
    const pronouns = String(sheet.pronouns ?? "");
    const roleName = String(sheet.role ?? "").trim();
    const styleName = String(sheet.style ?? "").trim();
    const readyToRoll = [2, 3, 4, 5].includes(Number(sheet.number));
    const dieTexture = crew && canRoll ? diceTexturePreviewStyle(diceLook.texture, 6) : undefined;
    const editLabel = editingSheet ? "Done editing character sheet" : "Edit character sheet";
    return (
      <div className="character-profile">
        <div
          className={`character-portrait-frame${photo || (portraits && sheet[portraits.field] && !twin) ? " has-portrait" : ""}`}
        >
          {photo ? (
            <PortraitImage
              src={crew ? crewPortraitSource(selected.portraitFilename, photo) : photo}
              alt={`${selected.name} portrait`}
            />
          ) : twin && canEdit ? (
            <button
              type="button"
              className="packet-guide-twin-prompt"
              data-appearance={portraits?.appearance ?? "theme"}
              disabled={busy || !!selected.creation}
              aria-haspopup="dialog"
              onClick={pickPortrait}
            >
              <StarPortrait guide={portraits!} book={String(sheet[portraits!.field])} />
              {selected.creation ? pickerLabel + " after creation" : (portraits?.mirrorLabel ?? "Mirror a portrait")}
            </button>
          ) : portraits && sheet[portraits.field] ? (
            <StarPortrait guide={portraits} book={String(sheet[portraits.field])} />
          ) : crew && sheet.role ? (
            <CrewPortrait role={String(sheet.role)} />
          ) : (
            <UserRound aria-hidden="true" />
          )}
          {canEdit && (!twin || (photo && !selected.creation)) && (
            <div className="character-portrait-actions">
              {(crew || portraits) && (
                <button
                  type="button"
                  title={pickerLabel}
                  aria-label={pickerLabel}
                  aria-haspopup="dialog"
                  disabled={busy}
                  onClick={pickPortrait}
                >
                  <ArrowLeftRight aria-hidden="true" />
                </button>
              )}
              {!twin && (
                <label title={selected.portraitUrl ? "Replace portrait" : "Upload portrait"}>
                  {crew || portraits ? (
                    <Upload aria-hidden="true" />
                  ) : (
                    <>
                      <ImagePlus aria-hidden="true" />
                      <span>{selected.portraitUrl ? "Replace" : "Upload"}</span>
                    </>
                  )}
                  <input
                    type="file"
                    aria-label={crew || portraits ? "Upload portrait" : undefined}
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    disabled={busy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      void uploadPortrait(file);
                    }}
                  />
                </label>
              )}
              {selected.portraitUrl && (
                <button
                  type="button"
                  onClick={() => void removePortrait()}
                  disabled={busy}
                  aria-label={`Remove ${selected.name} portrait`}
                  title="Remove portrait"
                >
                  <Trash2 aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        <div className={`character-sheet-heading${rails?.header ? " character-profile-heading" : ""}`}>
          <div className="character-sheet-actions">
            {canWrite && dccAdvancement && !pendingAlignment && !buildingDcc && (
              <DccLevelButton
                sheet={sheet}
                rules={dccAdvancement}
                gm={role === "gm"}
                editable={canWrite}
                busy={busy}
                onOpen={async () => {
                  if (await persistCurrent()) setDccLevelOpen(true);
                }}
              />
            )}
            {canWrite && (playFields || crew) && (
              <button
                type="button"
                className={dccAdvancement ? "secondary-button" : "character-sheet-edit"}
                aria-label={editLabel}
                title={crew ? editLabel : undefined}
                aria-pressed={editingSheet}
                onClick={async () => {
                  if (editingSheet && !(await persistCurrent())) return;
                  setEditingSheet(!editingSheet);
                }}
              >
                {editingSheet ? <Check size={16} /> : <Pencil size={16} />}
                {!crew && (editingSheet ? "Done" : "Edit sheet")}
              </button>
            )}
            {closeSheetButton}
            {crew && canRoll && (
              <button
                type="button"
                className="crew-roll-die"
                aria-label="Roll 1d6 in chat"
                title={readyToRoll ? "Roll 1d6 in chat" : "Choose a personality number first"}
                disabled={busy || !readyToRoll}
                aria-haspopup="dialog"
                onClick={() => void openCrewRoll()}
              >
                <span
                  aria-hidden="true"
                  style={{
                    backgroundColor: diceLook.body,
                    color: diceLook.ink,
                    borderColor: diceLook.accent,
                    ...dieTexture
                  }}
                >
                  {!dieTexture && "6"}
                </span>
              </button>
            )}
          </div>
          {crew ? (
            canEdit && editingSheet ? (
              <div className="crew-sheet-name crew-name-editor">
                <input
                  aria-label="Character name"
                  ref={nameInputRef}
                  value={name}
                  onChange={(event) => changeName(event.target.value)}
                />
                <CrewPronouns value={pronouns} disabled={busy} onChange={(value) => setField("pronouns", value)} />
              </div>
            ) : (
              <>
                <h2 className="crew-sheet-name">
                  {name}
                  {roleName && (
                    <>
                      {" "}
                      <span>{roleName}</span>
                    </>
                  )}
                </h2>
                {(pronouns.trim() || styleName) && (
                  <div className="crew-sheet-byline">
                    {pronouns.trim() && <span>{pronouns.trim()}</span>}
                    {styleName && (
                      <strong>
                        <CrewEmblem style={styleName} />
                        {styleName}
                      </strong>
                    )}
                  </div>
                )}
              </>
            )
          ) : titleParts?.title ? (
            canEdit ? (
              <div className="dcc-name-editor">
                <label>
                  Character name
                  <input ref={nameInputRef} value={name} onChange={(event) => changeName(event.target.value)} />
                </label>
                <label>
                  Connecting text
                  <input
                    value={titleParts.connector}
                    onChange={(event) => setField("titleConnector", event.target.value)}
                  />
                </label>
                <div>
                  <small>Class title (read-only)</small>
                  <strong>{titleParts.title}</strong>
                </div>
              </div>
            ) : (
              <h2 className="dcc-sheet-name">{dccSheetName(name, sheet)}</h2>
            )
          ) : (
            <label>
              {!rails?.header && "Character name"}
              <input
                aria-label="Character name"
                ref={nameInputRef}
                value={name}
                onChange={(event) => changeName(event.target.value)}
                disabled={!canEdit}
              />
            </label>
          )}
          {canRoll &&
            !selected.creation &&
            onSheetRoll &&
            sheetRolls?.map((button) => (
              <button
                key={button.id}
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (await persistCurrent()) {
                    onClose();
                    onSheetRoll(selected.id, button.id);
                  }
                }}
              >
                {button.label} ({button.expression})
              </button>
            ))}
          {canEdit && capabilities.nameGenerator && (
            <button
              type="button"
              disabled={busy}
              onClick={() => changeName(generateName(capabilities.nameGenerator!, sheet, name))}
            >
              Roll name
            </button>
          )}
          {rails?.header && renderSection(rails.header)}
          {crewIntro && canEdit && editingSheet && renderSection(crewIntro)}
          {entranceQuestion && (
            <p id="crew-sheet-entrance" className="crew-sheet-entrance" aria-live="polite">
              <strong>Entrance</strong> {entranceQuestion}
            </p>
          )}
          {crewLayout?.goal && (
            <div className="crew-sheet-entrance crew-sheet-goal" data-crew-field="goal">
              <strong>Goal</strong>{" "}
              {canEdit && editingSheet ? (
                <textarea
                  aria-label={crewLayout.goal.label}
                  placeholder={crewLayout.goal.placeholder}
                  rows={2}
                  value={String(sheet.goal ?? "")}
                  onChange={(event) => setField("goal", event.target.value)}
                />
              ) : (
                String(sheet.goal ?? "").trim() || "—"
              )}
            </div>
          )}
          {(pendingAlignment || buildingDcc) && dccSheetView && (
            <button
              type="button"
              onClick={async () => {
                if (!(await persistCurrent())) return;
                setEditingSheet(false);
                setDccSheetView(false);
              }}
            >
              {buildingDcc ? "Continue character builder" : "Choose alignment"}
            </button>
          )}
          {roomTags.enabled && (
            <TagField
              tags={roomTags.tagsOn("character", selected.id)}
              vocabulary={roomTags.vocabulary}
              canEdit={canEdit}
              label="Tags"
              of={selected.name}
              hint="Faction, arc, whatever you look them up by"
              onChange={(next) => roomTags.save("character", selected.id, next)}
            />
          )}
          {folio && sections.filter((section) => section.id === folio.identity).map(renderSection)}
        </div>
      </div>
    );
  }

  if (onAcceptInvitation && !readOnly && role === "player") {
    if (!roomDefinition || activeId != null) return null;
    const label = coreHeroCreation ? "Build a hero" : (creationDefinition?.label ?? "Build a character");
    const chooseExisting = characters.some(
      (character) => character.ownerAccountId === accountId || character.ownerAccountId == null
    )
      ? onAcceptInvitation
      : undefined;
    const begin = () => {
      onAcceptInvitation();
      if (coreHeroCreation) setCoreBuildOpen("entry");
      else if (creationDefinition) void buildCharacter();
      else if (dccFunnel && dccAdvancement) setDccStartingOpen("mode");
    };
    return createPortal(
      crew || guide ? (
        <Invitation
          guide={guide!}
          label={label}
          busy={busy}
          onStart={begin}
          onDismiss={onClose}
          onChooseExisting={chooseExisting}
        />
      ) : (
        <Modal title={label} onClose={onClose}>
          <div className="stack-form hero-entry-prompt">
            <p>You don’t have a {coreHeroCreation ? "Hero" : "character"} assigned at this table yet.</p>
            <div className="hero-entry-actions">
              <button type="button" className="secondary-button" onClick={onClose}>
                Later
              </button>
              {chooseExisting && (
                <button type="button" className="secondary-button" onClick={chooseExisting}>
                  Choose existing
                </button>
              )}
              <button type="button" className="primary-button" autoFocus onClick={begin}>
                {label}
              </button>
            </div>
          </div>
        </Modal>
      ),
      portalHost ?? document.body
    );
  }

  const coreBuilder = !readOnly && coreBuildOpen && coreHeroCreation && (
    <CoreHeroBuilder
      draftKey={wizardScope + ":hero"}
      definition={coreHeroCreation}
      rulesMarkdown={rulesMarkdown}
      onCreate={createCoreHero}
      onClose={coreBuildOpen === "entry" ? onClose : () => setCoreBuildOpen(undefined)}
    />
  );
  if (coreBuildOpen === "entry" && coreBuilder) return createPortal(coreBuilder, portalHost ?? document.body);

  return createPortal(
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void requestClose();
      }}
    >
      <section
        className="modal modal-wide character-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Characters"
        data-crew={crew ? "" : undefined}
      >
        {error && <p className="form-error character-error">{error}</p>}
        {checkStat && selected && dccAdvancement && canRoll && (
          <DccCheckDialog
            stat={checkStat}
            rules={dccAdvancement}
            stock={itemCatalogue.equipment}
            profile={checkProfile(dccAdvancement, sheet)}
            thiefChecks={dccAdvancement.creation.thiefChecks}
            sheet={sheet}
            modifiers={dccAdvancement.modifiers}
            close={() => setCheckStat(undefined)}
            roll={async (options) => {
              if (!(await persistCurrent())) throw new Error("Save the character before rolling.");
              const { message } = await api<{ message: ChatMessage }>(
                `/api/rooms/${roomId}/characters/${selected.id}/check`,
                {
                  method: "POST",
                  body: JSON.stringify(options)
                }
              );
              setRolled(message.body);
              onRolled(message);
            }}
          />
        )}
        {rolled && <p className="character-rolled">{rolled}</p>}
        <div className="character-workspace">
          <aside className="character-index" aria-label="Available characters">
            <div className="character-index-title">
              <h2>Characters</h2>
              {(!selected || !definition) && closeSheetButton}
            </div>
            {characters.length === 0 && (
              <p>No compatible characters yet.{showAlternateCreation && " Create one below to begin."}</p>
            )}
            {grouped ? (
              <>
                {roster.mine.map(renderIndexRow)}
                {roster.party.length > 0 && <p className="character-index-heading">{partyLabel}</p>}
                {roster.party.map(renderIndexRow)}
                {roster.elsewhere.length > 0 && (
                  <>
                    {showAllCharacters && <p className="character-index-heading">Other characters</p>}
                    {visibleElsewhere.map(renderIndexRow)}
                    <button
                      type="button"
                      className="character-index-toggle"
                      aria-expanded={showAllCharacters}
                      onClick={() => setShowAllCharacters((current) => !current)}
                    >
                      {showAllCharacters ? "Show fewer" : `Show all (${roster.elsewhere.length})`}
                    </button>
                  </>
                )}
              </>
            ) : (
              characters.map(renderIndexRow)
            )}
            {unavailable.length > 0 && (
              <details>
                <summary>Needs additional rules ({unavailable.length})</summary>
                {unavailable.map((character) => (
                  <p key={character.id}>
                    <strong>{character.name}</strong>: {character.reason}
                  </p>
                ))}
              </details>
            )}
            {showAlternateCreation && contextChoices && contextChoices.profiles.length > 1 && (
              <label>
                New Hero rules
                <select value={newProfile} disabled={busy} onChange={(event) => setNewProfile(event.target.value)}>
                  {contextChoices.profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {showAlternateCreation && (
              <button
                type="button"
                className="character-index-create"
                onClick={() => {
                  if (dccFunnel) {
                    setError("");
                    setDccCreateMenu("new");
                  } else void createCharacter();
                }}
                disabled={busy}
              >
                <Plus size={15} aria-hidden="true" />
                <span>{crew || guide ? "Blank sheet" : "New character"}</span>
              </button>
            )}
            {showAlternateCreation && creationDefinition && ((!crew && !guide) || selected) && (
              <button
                type="button"
                className="character-index-create"
                onClick={() => void buildCharacter()}
                data-crew-start={crew ? "" : undefined}
                disabled={busy}
              >
                <Dices size={15} aria-hidden="true" />
                <span>{creationDefinition.label}</span>
              </button>
            )}
            {!readOnly && coreHeroCreation && (
              <button
                type="button"
                className="character-index-create"
                disabled={busy}
                onClick={() => setCoreBuildOpen("roster")}
              >
                <Dices size={15} aria-hidden="true" />
                <span>Hero builder</span>
              </button>
            )}
          </aside>
          {selected && definition ? (
            <SheetRuleContext.Provider value={renderRuleHelp}>
              <form
                className={`character-sheet${compactDcc ? " dcc-compact-sheet" : ""}${folio ? " folio-sheet" : ""}${playFields ? " character-play-sheet" : ""}`}
                onSubmit={(event) => event.preventDefault()}
              >
                {!coreHeroCreation && canEdit && selected.ruleContext && contextChoices && (
                  <CharacterRuleContextEditor
                    context={selected.ruleContext}
                    requiredModules={selected.requiredModules}
                    choices={contextChoices}
                    lockedResolutions={selected.lockedResolutions}
                    busy={busy}
                    onSave={changeRuleContext}
                  />
                )}
                {selected.link && (
                  <div className="character-rule-context">
                    <p>
                      {selected.link.side === "avatar" ? selected.link.label : "Original character"} · Shares{" "}
                      {selected.link.sharedFields
                        .map(
                          (key) =>
                            definition.sections.flatMap((section) => section.fields).find((field) => field.key === key)
                              ?.label ?? key
                        )
                        .join(", ")}{" "}
                      with its linked sheet.
                    </p>
                    {(canEdit || readOnly) &&
                      characters.some((character) => character.id === selected.link!.counterpartId) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void selectCharacter(selected.link!.counterpartId)}
                        >
                          Open {selected.link.side === "real" ? selected.link.label : "original character"}
                        </button>
                      )}
                  </div>
                )}
                {canEdit && !selected.link && linkChoices.length > 0 && (
                  <details className="character-rule-context">
                    <summary>Add linked sheet</summary>
                    <p>
                      Shared fields are edited once for both sheets. Other fields remain separate. Ownership changes
                      apply to both sheets.
                    </p>
                    <label>
                      Name
                      <input
                        value={avatarName}
                        maxLength={80}
                        disabled={busy}
                        onChange={(event) => setAvatarName(event.target.value)}
                      />
                    </label>
                    {contextChoices && (
                      <label>
                        Rules profile
                        <select
                          value={avatarProfile || newContext?.profile || ""}
                          disabled={busy}
                          onChange={(event) => setAvatarProfile(event.target.value)}
                        >
                          {contextChoices.profiles.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                              {profile.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {linkChoices.map((choice) => (
                      <button
                        key={choice.modeId}
                        type="button"
                        disabled={busy || !avatarName.trim()}
                        onClick={() => void createLinkedCharacter(choice.modeId)}
                      >
                        Create {choice.label}
                      </button>
                    ))}
                  </details>
                )}
                {!folio && renderProfile()}
                {(canMakeActive || canClaim || (canEdit && selected.creation && creationDefinition)) && (
                  <div className="character-actions">
                    {canEdit && selected.creation && creationDefinition && (
                      <button type="button" onClick={() => void resumeBuild(selected.id)} disabled={busy}>
                        <Dices size={16} />{" "}
                        {crew
                          ? "Resume crew file"
                          : guide
                            ? guide.resumeLabel
                            : "Carry on with " + creationDefinition.label.toLocaleLowerCase()}
                      </button>
                    )}
                    {canMakeActive && (
                      <button
                        type="button"
                        onClick={() =>
                          perform(`/api/rooms/${roomId}/active-character`, "PATCH", { characterId: selected.id })
                        }
                      >
                        <Check size={16} /> Make active
                      </button>
                    )}
                    {canClaim && (
                      <button
                        type="button"
                        onClick={() => perform(`/api/rooms/${roomId}/characters/${selected.id}/claim`, "POST")}
                      >
                        <Check size={16} /> Claim & activate
                      </button>
                    )}
                  </div>
                )}
                {selected.warnings.length > 0 && (
                  <section className="character-warnings" aria-label="Rules warnings">
                    <strong>Check the sheet</strong>
                    {selected.warnings.map((warning) => (
                      <p key={warning}>{warning}</p>
                    ))}
                  </section>
                )}
                {crew ? (
                  <div className="crew-sheet-body">
                    {(crewLayout?.body ?? sections).map(renderSection)}
                    {definition.lists.map(renderList)}
                    {crewLayout && renderSection(crewLayout.legacy)}
                  </div>
                ) : folio ? (
                  <div className="folio-spread">
                    <div className="folio-page folio-page-left">
                      <div className="folio-wordmark">
                        {folio.title}
                        <span>HERO SHEET</span>
                      </div>
                      {renderProfile()}
                      <div className="folio-left-columns">
                        <div className="folio-stats">
                          {outgunnedFolio && canEdit && folio.stats.length > 0 && (
                            <div className="folio-stat-controls">
                              {renderEditToggle("stats", "Attributes and Skills")}
                            </div>
                          )}
                          {folio.stats.flatMap((id) => sections.filter((s) => s.id === id)).map(renderSection)}
                        </div>
                        <div className="folio-main">
                          {folio.main.flatMap((id) => sections.filter((s) => s.id === id)).map(renderSection)}
                        </div>
                      </div>
                    </div>
                    <div className="folio-page folio-page-right">
                      <div className={`folio-aside${outgunnedFolio ? " outgunned-folio-aside" : ""}`}>
                        {folioAside.map((id) => {
                          const section = sections.find((s) => s.id === id);
                          if (id === "resources" && section && folioCash) {
                            return (
                              <div className="outgunned-folio-resources" key={id}>
                                {renderSection(section)}
                                {renderSection(folioCash)}
                              </div>
                            );
                          }
                          const list = definition.lists.find((list) => list.key === id);
                          return section ? renderSection(section) : list ? renderList(list) : null;
                        })}
                      </div>
                      {definition.lists.filter((list) => !folio.aside.includes(list.key)).map(renderList)}
                    </div>
                    <div className={`folio-overflow${outgunnedFolio ? " outgunned-folio-overflow" : ""}`}>
                      {folioOverflow.map(renderSection)}
                    </div>
                  </div>
                ) : rails ? (
                  <>
                    <div className="character-layout character-layout-monolith">
                      <div className="character-layout-rail character-layout-left">
                        {sections.filter((section) => rails.left.has(section.id)).map(renderSection)}
                      </div>
                      <div className="character-layout-main">
                        {sections.filter((section) => !rails.placed.has(section.id)).map(renderSection)}
                      </div>
                      <div className="character-layout-talents">
                        {sections.filter((section) => rails.feature.has(section.id)).map(renderSection)}
                      </div>
                      <div className="character-layout-rail character-layout-right">
                        {definition.lists.filter((list) => rails.lists.has(list.key)).map(renderList)}
                        {[...rails.right]
                          .map((id) => sections.find((section) => section.id === id))
                          .filter((section) => section !== undefined)
                          .map(renderSection)}
                      </div>
                    </div>
                    {definition.lists.filter((list) => !rails.lists.has(list.key)).map(renderList)}
                  </>
                ) : (
                  <>
                    {(statSections.length > 0 || compactSections.length > 0) && (
                      <div className="character-section-band">
                        {statSections.length > 0 && (
                          <div className="character-band-stats">{statSections.map(renderSection)}</div>
                        )}
                        {compactSections.length > 0 && (
                          <div className="character-band-compact">{compactSections.map(renderSection)}</div>
                        )}
                      </div>
                    )}
                    {wideSections.map(renderSection)}
                    {definition.lists.map(renderList)}
                  </>
                )}
              </form>
              {fullWidthEntries.map((field) => {
                const section = (
                  <section
                    key={field.key}
                    className="character-sheet character-workspace-section"
                    aria-label={field.label}
                  >
                    <fieldset className="character-rule-fieldset">
                      <legend>
                        <span>{field.label}</span>
                        {canEdit && (
                          <button
                            type="button"
                            className="character-legend-add"
                            aria-label={`Add ${singularLabel(field.label).toLowerCase()}`}
                            onClick={() => addEntry(field)}
                          >
                            <Plus aria-hidden="true" />
                          </button>
                        )}
                        {field.key === "spells" && <SpellbookToggle />}
                      </legend>
                      {renderEntriesField(field)}
                    </fieldset>
                  </section>
                );
                return dccAdvancement && field.key === "spells" ? (
                  <DccSpellbook
                    key={selected.id}
                    count={readEntries(sheet.spells).length}
                    requestRules={() => setRequestedRulesRoom(roomId)}
                  >
                    {section}
                  </DccSpellbook>
                ) : (
                  section
                );
              })}
              <footer className="character-actions character-actions-footer">
                {canMoveToPool && (
                  <button
                    type="button"
                    onClick={() => perform(`/api/rooms/${roomId}/characters/${selected.id}/unassign`, "POST")}
                  >
                    <UserMinus size={16} /> Move to pool
                  </button>
                )}
                <small className="character-ownership">
                  {selected.ownerUsername ? `Owned by ${selected.ownerUsername}` : "Unassigned room character"}
                  {selected.activeBy.length > 0 &&
                    ` · Active: ${selected.activeBy.map((item) => item.displayName).join(", ")}`}
                </small>
                {canDelete && (
                  <button
                    type="button"
                    className="character-delete"
                    disabled={busy}
                    onClick={() => setDeleteTarget(selected.id)}
                  >
                    <Trash2 size={16} /> Delete character
                  </button>
                )}
              </footer>
            </SheetRuleContext.Provider>
          ) : (
            <div className="character-empty">
              {(crew || guide) && creationDefinition && !readOnly && showAlternateCreation ? (
                <Invitation
                  guide={guide!}
                  label={creationDefinition.label}
                  onStart={() => void buildCharacter()}
                  busy={busy}
                />
              ) : (
                <>
                  <p className="eyebrow">First join</p>
                  {readOnly ? (
                    <h3>Select a character to view their sheet.</h3>
                  ) : (
                    <>
                      <h3>Choose how you enter the story.</h3>
                      <p>
                        Create a new character, select one you already own, or claim an unassigned character from the
                        room.
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <RuleTray />
      </section>
      {canDelete && deleteTarget !== undefined && (deleteTarget === "drafts" || deleteTarget === selected?.id) && (
        <CharacterDeleteDialog
          key={deleteTarget}
          target={
            deleteTarget === "drafts"
              ? characters
                  .filter((character) => draftCharacterIds.includes(character.id))
                  .map((character) => character.name)
                  .join(", ")
              : selected!.name
          }
          onCancel={() => setDeleteTarget(undefined)}
          onConfirm={(confirmation) => {
            setDeleteTarget(undefined);
            if (deleteTarget === "drafts") void discardDrafts(confirmation);
            else void perform(`/api/rooms/${roomId}/characters/${deleteTarget}`, "DELETE", { confirmation });
          }}
        />
      )}
      {renderSlotDialog()}
      {coreBuilder}
      {instafunnelLevel && dccAdvancement?.creation.instafunnel && (
        <DccInstafunnel
          draftKey={wizardScope + ":instafunnel:" + instafunnelLevel}
          level={instafunnelLevel}
          roomId={roomId}
          messages={dccAdvancement.creation.instafunnel}
          onClose={() => setInstafunnelLevel(undefined)}
          onPromote={async (survivor) => {
            if (!(await persistCurrent())) throw new Error("Save the current sheet before promoting the survivor.");
            if (savedSurvivor.current === undefined) {
              const result = await api<{ character: Character }>(`/api/rooms/${roomId}/characters`, {
                method: "POST",
                body: JSON.stringify({
                  name: String(survivor.occupation),
                  sheet: survivor
                })
              });
              savedSurvivor.current = result.character.id;
            }
            await load(savedSurvivor.current);
            setInstafunnelLevel(undefined);
          }}
        />
      )}
      {dccCreateMenu && (
        <Modal
          title={dccCreateMenu === "new" ? "New character" : "Choose a blank sheet"}
          showEyebrow={false}
          onClose={() => {
            if (!busy) setDccCreateMenu(undefined);
          }}
        >
          <div className="dcc-create-menu">
            {dccCreateMenu === "new" ? (
              <>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void createCharacter(true)}
                >
                  Roll level 0 character
                </button>
                {dccFunnel && dccAdvancement?.creation.instafunnel && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => {
                      setDccCreateMenu(undefined);
                      savedSurvivor.current = undefined;
                      setDccStartingOpen("instafunnel");
                    }}
                  >
                    Instafunnel™
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => {
                    setDccCreateMenu(undefined);
                    setDccStartingOpen("mode");
                  }}
                >
                  Build a character
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setDccCreateMenu("blank")}
                >
                  Create a blank character sheet
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void createCharacter(false, undefined, "zero")}
                >
                  Level 0
                </button>
                {Object.keys(dccAdvancement?.classes ?? {})
                  .filter((key) => !sheetClasses || sheetClasses.some((option) => option.value === key))
                  .map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void createCharacter(false, undefined, key)}
                    >
                      {sheetClasses?.find((option) => option.value === key)?.label ??
                        key[0].toUpperCase() + key.slice(1)}
                    </button>
                  ))}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setDccCreateMenu("new");
                  }}
                >
                  Back
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </Modal>
      )}
      {dccStartingOpen === "mode" && (
        <Modal title="Build a character" showEyebrow={false} onClose={() => setDccStartingOpen(undefined)}>
          <div className="dcc-create-menu">
            <button type="button" className="secondary-button" onClick={() => setDccStartingOpen("manual")}>
              Manual
            </button>
            <button type="button" className="secondary-button" onClick={() => setDccStartingOpen("random")}>
              Random
            </button>
          </div>
        </Modal>
      )}
      {dccStartingOpen === "manual" && manualLevel !== undefined && (
        <DccManualBuild
          markdown={rulesMarkdown}
          draftKey={wizardScope + ":manual:" + manualLevel}
          roomId={roomId}
          level={manualLevel}
          busy={busy}
          error={error}
          onClose={() => setManualLevel(undefined)}
          onCreate={(answers) => void createCharacter(false, manualLevel, undefined, answers)}
        />
      )}
      {dccStartingOpen && dccStartingOpen !== "mode" && manualLevel === undefined && (
        <DccStartingLevel
          levelZero={dccStartingOpen !== "instafunnel"}
          busy={busy}
          error={error}
          levelOne={Boolean(dccAdvancement && Object.values(dccAdvancement.classes).every((cls) => cls.startingGold))}
          levelTwo={Boolean(
            dccAdvancement &&
            Object.values(dccAdvancement.classes).every((cls) => cls.startingGold?.levelTwoBonus !== undefined)
          )}
          onStart={(level) => {
            if (dccStartingOpen === "instafunnel") {
              setDccStartingOpen(undefined);
              if (level !== 0) setInstafunnelLevel(level);
            } else if (dccStartingOpen === "manual") setManualLevel(level);
            else void createCharacter(false, level);
          }}
          onClose={() => {
            if (!busy) setDccStartingOpen(dccStartingOpen === "instafunnel" ? undefined : "mode");
          }}
        />
      )}
      {selected && dccAdvancement && pendingAlignment && (
        <DccFunnelAlignment
          draftKey={wizardKey(selected.id)}
          onCancel={dccExit.requestExit}
          key={selected.id}
          savedName={selected.name === newCharacterName ? "" : selected.name}
          name={name === newCharacterName ? "" : name}
          onNameChange={(value) => changeName(value || newCharacterName)}
          sheet={selected.sheet}
          abilityOrder={dccAdvancement.creation.abilityOrder}
          occupationDescriptions={dccAdvancement.creation.occupationDescriptions}
          descriptions={dccAdvancement.creation.alignmentDescriptions}
          visible={!dccSheetView && !dccStartingOpen}
          onDismiss={() => {
            setEditingSheet(false);
            setDccSheetView(true);
          }}
          onChoose={async (startingAlignment) => {
            if (!(await persistCurrent())) throw new Error("Save the current sheet before choosing alignment.");
            await api(`/api/rooms/${roomId}/characters/${selected.id}`, {
              method: "PATCH",
              body: JSON.stringify({ startingAlignment })
            });
            clearWizardDraft(wizardKey(selected.id));
            await load(selected.id);
          }}
        />
      )}
      {(dccLevelOpen || (buildClass && !dccSheetView && !dccStartingOpen)) &&
        dccAdvancement &&
        selected &&
        canWrite && (
          <DccLevelUp
            draftKey={buildClass ? wizardKey(selected.id) : undefined}
            roomId={roomId}
            rulesMarkdown={rulesMarkdown}
            key={`${selected.id}-${selected.sheet.level}`}
            sheet={buildClass ? selected.sheet : sheet}
            rules={dccAdvancement}
            weaponTypes={dccLuckyWeaponTypes(itemCatalogue)}
            gm={role === "gm"}
            enabledClasses={definition?.sections
              .flatMap((s) => s.fields)
              .find((f) => f.key === "class")
              ?.options?.map((o) => o.value)}
            endpoint={`/api/rooms/${roomId}/characters/${selected.id}/level-up`}
            onClose={() => (buildClass ? dccExit.requestExit() : setDccLevelOpen(false))}
            onApplied={async () => {
              if (buildClass) clearWizardDraft(wizardKey(selected.id));
              await load(selected.id);
              setDccLevelOpen(false);
            }}
          />
        )}
      {selected && outfitter?.character === selected.id && canWrite && dccAdvancement && (
        <DccOutfitter
          shopping={outfitter.mode}
          rules={dccAdvancement.creation}
          initialName={selected.name}
          sheet={sheet}
          catalogue={itemCatalogue}
          onClose={() => setOutfitter(undefined)}
          onFinish={async (_, purchases) => {
            await api(
              `/api/rooms/${roomId}/characters/${selected.id}/${outfitter.mode === "add" ? "possessions" : "shop"}`,
              {
                method: "POST",
                body: JSON.stringify({ purchases })
              }
            );
            setOutfitter(undefined);
            await load(selected.id);
          }}
        />
      )}
      {selected &&
        dccAdvancement &&
        buildingDcc &&
        !pendingAlignment &&
        !buildClass &&
        !dccSheetView &&
        !dccStartingOpen && (
          <DccOutfitter
            rules={dccAdvancement.creation}
            key={selected.id}
            draftKey={wizardKey(selected.id)}
            initialName={selected.name}
            sheet={selected.sheet}
            catalogue={itemCatalogue}
            onClose={dccExit.requestExit}
            onFinish={async (name, purchases) => {
              if (!(await persistCurrent()))
                throw new Error("Save the current sheet before finishing character creation.");
              await api(`/api/rooms/${roomId}/characters/${selected.id}/finish-build`, {
                method: "POST",
                body: JSON.stringify({ name, purchases })
              });
              clearWizardDraft(wizardKey(selected.id));
              await load(selected.id);
            }}
          />
        )}
      {advancementOpen && coreHeroCreation && advancementGrant && (
        <CoreAdvancementForm
          definition={coreHeroCreation}
          grant={advancementGrant}
          sheet={sheet}
          onApply={applyCoreAdvancement}
          onClose={() => setAdvancementOpen(false)}
        />
      )}
      {crew && canRoll && selected && crewRollId === selected.id && (
        <CrewRollDialog
          target={Number(sheet.number)}
          onCancel={() => setCrewRollId(undefined)}
          onRoll={(approach) => {
            onClose();
            onCrewRoll(selected.id, approach);
          }}
        />
      )}
      {portraits && canEdit && selected && portraitPickerId === selected.id && (
        <PacketPortraitPicker
          guide={portraits}
          roomId={roomId}
          book={String(sheet[portraits.field] ?? "")}
          cast={characters}
          character={selected}
          onCharacter={updatePortrait}
          onClose={() => setPortraitPickerId(undefined)}
        />
      )}
      {!portraits && crew && canEdit && selected && portraitPickerId === selected.id && (
        <CrewPortraitPicker
          roomId={roomId}
          role={String(sheet.role ?? "")}
          character={selected}
          onCharacter={updatePortrait}
          onClose={() => setPortraitPickerId(undefined)}
        />
      )}
      {selected && (pendingAlignment || buildingDcc) && dccExit.exitDialog}
      {building && definition && creationDefinition && (
        <CharacterBuilder
          key={building.id}
          draftKey={wizardKey(building.id)}
          onDiscard={discardAction(building)}
          roomId={roomId}
          system={system}
          character={building}
          definition={creationDefinition}
          sheetDefinition={definition}
          itemCatalogue={itemCatalogue}
          rulesMarkdown={rulesMarkdown}
          onCharacter={(character) => {
            setCharacters((current) => current.map((item) => (item.id === character.id ? character : item)));
          }}
          onClose={() => {
            setBuildingId(undefined);
            void load(building.id);
          }}
        />
      )}
    </div>,
    portalHost ?? document.body
  );
}
