import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Dice1, Dices, X, Zap } from "lucide-react";
import type {
  CharacterEntry,
  CharacterSheetDefinition,
  ChatMessage,
  CoreAttackTarget,
  CoreChaseRollOption,
  CoreHeroHealingOption,
  CoreProtectionStatus,
  CoreRepairOption,
  CoreRollGear,
  CoreRollHero,
  CoreTreatmentOption,
  DicePresentation,
  DiceRules,
  MatchingRollMove,
  MatchingRollProgress,
  SavePosition
} from "@devils-toys/shared";
import { api } from "./api";
import { DiceCountRow, DiceStepButtons } from "./DiceCountRow";
import { Modal } from "./Modal";
import { RulesMarkdown } from "./RulesMarkdown";
import { findRuleExcerpt } from "./rules";
import { opposingChecks, type SaveRollSetup } from "./save-roll";
import { canEditCharacter } from "./character-permissions";
import {
  applyCoreProtection,
  savePoolExpression,
  assessCoreDanger,
  assessCoreDifficulty,
  CORE_CAREFREE_WEAPONS,
  CORE_COMBAT_RANGE_LABELS,
  CORE_COMBAT_RANGES,
  CORE_DIFFICULTIES,
  CORE_SUPPORT_ATTRIBUTES,
  coreCounterattackValue,
  coreCoverMoveCost,
  coreDifficultyCost,
  coreDifficultyLabel,
  coreDifficultySets,
  coreHeroPool,
  coreMayUseFullAuto,
  coreShotRange,
  coreSuccessValue,
  coreSuccessValueLabel,
  SUPPORTED_DIE_SIDES,
  freeRollSides,
  limitDiceModifier,
  type CoreCarefreeWeapon,
  type CoreCombatRange,
  type CoreDifficulty,
  type CoreSupportingRollSource,
  type CoreSupportAttribute,
  type CustomDie
} from "@devils-toys/shared";
import { CorePlanBPanel } from "./CorePlanBPanel";
import { CoreCoverChooser, type CoverMove } from "./CoreCoverChooser";
import { coreCoverModifier, coreTargetDiceModifier, type CoreCoverOptions } from "@devils-toys/shared";
import { MatchingDiceFaces, MatchingResultHeading, matchingMoveLabels, RollDeadline } from "./MatchingRollCard";
import type { DicePreferences, DicePresentationPolicy, DiceThemeId } from "@devils-toys/shared";
import { DicePreferencesPanel } from "./DicePreferencesPanel";
import { DiceThemePicker } from "./ThemePicker";
import { entryName } from "./character-entries";

type RollMode = "dice" | "matching" | "save" | "skill" | "damage";
type DamagePosition = "normal" | "impaired" | "enhanced";
type Selection = "" | "separate" | "kh1" | "kl1" | "dh1" | "dl1";
type RollVisibility = "public" | "private" | "invisible";
const diceRuleTitles = {
  rolling: "Rolling rules",
  reckless: "Act recklessly",
  gamble: "Gamble",
  dangerous: "Dangerous Roll",
  reroll: "Re-roll",
  "free-reroll": "Free Re-roll"
} as const;
type DiceRule = keyof typeof diceRuleTitles;
const rerollHelp = {
  reroll: "Reroll unmatched dice. If you don’t improve, lose the success you risked.",
  "free-reroll": "Use when a rule grants it. Reroll unmatched dice with no risk to successes, even if you have none."
};
const difficultyReminders: Record<CoreDifficulty, string> = {
  basic: "1 pair",
  "double-basic": "2 pairs",
  critical: "3 of a kind",
  "double-critical": "2 triples",
  extreme: "4 of a kind",
  "double-extreme": "2 sets of 4",
  impossible: "5 of a kind"
};

function HitLimitPicker({
  defense,
  maximum,
  limit,
  busy,
  onLimit
}: {
  defense: CoreDifficulty;
  maximum: number;
  limit?: number;
  busy: boolean;
  onLimit: (limit?: number) => void;
}) {
  const { dice, sets } = coreDifficultySets(defense);
  return (
    <fieldset className="dice-hit-picker">
      <legend>Maximum hits to spend (optional)</legend>
      <p className="system-dice-note">
        {maximum
          ? `Each hit costs ${coreDifficultyLabel(defense)} and deals 1 Grit. Damage shown is before Combo and target effects.`
          : `No hits available. Each hit needs ${coreDifficultyLabel(defense)}.`}
      </p>
      {maximum > 0 && (
        <div className="dice-hit-options">
          {Array.from({ length: maximum }, (_, index) => {
            const hits = index + 1;
            const all = hits === maximum;
            const damage = `${hits} Grit`;
            return (
              <button
                key={hits}
                type="button"
                className="secondary-button dice-hit-option"
                aria-label={`${all ? "Spend all hits" : `Spend up to ${hits} ${hits === 1 ? "hit" : "hits"}`} · ${damage}`}
                aria-pressed={all ? limit === undefined : limit === hits}
                disabled={busy}
                onClick={() => onLimit(all || limit === hits ? undefined : hits)}
              >
                <span className="dice-hit-symbol" aria-hidden="true">
                  {Array.from({ length: sets }, (_, set) => (
                    <span key={set}>
                      {Array.from({ length: dice }, (_, die) => (
                        <Dice1 key={die} size={16} />
                      ))}
                    </span>
                  ))}
                </span>
                <span>{all ? `All hits · ${damage}` : damage}</span>
              </button>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

export function rollVisibilityNotice(visibility: RollVisibility, isGm: boolean) {
  if (visibility === "private") {
    return isGm
      ? "Saved in the GM’s roll history. The table is told a roll was made."
      : "Only you and the GM see the result. The table is told a roll was made.";
  }
  if (visibility === "invisible") return "Saved in the GM’s roll history. The table is told nothing.";
  return "Everyone at the table sees the roll and its result.";
}

function DiceFeats({ name, entries }: { name: string; entries: CharacterEntry[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);

  return (
    <div
      className="dice-feats"
      data-open={open || undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        toggle.current?.focus();
      }}
    >
      <button
        ref={toggle}
        className="dice-feats-toggle"
        type="button"
        aria-label="Feats"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">Feats</span>
      </button>
      <div className="dice-feats-drawer" inert={!open}>
        <section
          id={panelId}
          className="dice-feats-panel"
          aria-label={`${name}’s Feats`}
          tabIndex={open ? 0 : undefined}
        >
          <h3>{name}’s Feats</h3>
          {entries.length ? (
            <ul>
              {entries.map((entry, index) => (
                <li key={index}>
                  <strong>{entryName(entry, index, "Feat")}</strong>
                  {entry.text.trim() && <p>{entry.text}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p>No Feats recorded.</p>
          )}
        </section>
      </div>
    </div>
  );
}

export function DiceModal({
  roomId,
  accountId,
  alwaysShowAllDice = false,
  diceRules,
  isGm,
  characterFeats,
  initialSave,
  initialTarget,
  supporting,
  resultHost,
  closedResults,
  onResultToken,
  onRolled,
  onClose,
  rollRulesQuery,
  combatRollsEnabled = true,
  groupRevision = 0,
  encounterRevision = 0,
  characterRevision = 0,
  readOnly = false,
  preferences,
  onPreferences,
  room3dEnabled = false,
  theme = "used",
  presentation
}: {
  roomId: number;
  accountId?: number;
  alwaysShowAllDice?: boolean;
  diceRules: DiceRules;
  isGm: boolean;
  characterFeats?: { characterId: number; name: string; entries: CharacterEntry[] };
  initialSave?: SaveRollSetup;
  initialTarget?: CoreAttackTarget;
  supporting?: CoreSupportingRollSource;
  resultHost: HTMLDivElement | null;
  closedResults: readonly string[];
  onResultToken: (token?: string) => void;
  onRolled: (message: ChatMessage, keepOpen?: boolean, heldDice?: DicePresentation) => void;
  onClose: () => void;
  rollRulesQuery: string;
  combatRollsEnabled?: boolean;
  groupRevision?: number;
  encounterRevision?: number;
  characterRevision?: number;
  readOnly?: boolean;
  room3dEnabled?: boolean;
  preferences?: DicePreferences;
  onPreferences?: (preferences: DicePreferences) => void;
  theme?: DiceThemeId;
  presentation?: DicePresentationPolicy;
}) {
  const check = diceRules.skillCheck;
  const fixed = check?.tiers ?? check?.results;
  const [presetCount, presetSides] = (check?.dice ?? "2d6").split("d").map(Number);
  const [mode, setMode] = useState<RollMode>(
    supporting
      ? "matching"
      : initialSave && diceRules.save
        ? "save"
        : diceRules.matchingPool
          ? "matching"
          : fixed
            ? "skill"
            : "dice"
  );
  const [ruleTopic, setRuleTopic] = useState<DiceRule>();
  const [ruleReference, setRuleReference] = useState<string>();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [savingDiceTheme, setSavingDiceTheme] = useState(false);
  const returnToRule = useRef<DiceRule | undefined>(undefined);
  const rulePopup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ruleTopic || ruleReference !== undefined) return;
    let current = true;
    void api<string>(`/api/rooms/${roomId}/rules`)
      .then((markdown) => {
        if (current) setRuleReference(markdown);
      })
      .catch(() => {
        if (current) setRuleReference("");
      });
    return () => {
      current = false;
    };
  }, [roomId, ruleTopic, ruleReference]);
  useEffect(() => {
    if (ruleTopic) {
      rulePopup.current?.closest(".modal")?.scrollTo({ top: 0 });
      rulePopup.current?.focus({ preventScroll: true });
    } else if (returnToRule.current) {
      document.getElementById(`dice-rule-${returnToRule.current}`)?.focus();
      returnToRule.current = undefined;
    }
  }, [ruleTopic]);
  const [count, setCount] = useState(1);
  const [poolCount, setPoolCount] = useState(3);
  const [coreHero, setCoreHero] = useState<CoreRollHero>();
  const [corePlanB, setCorePlanB] = useState(false);
  const [chaseOption, setChaseOption] = useState<CoreChaseRollOption>();
  const [pickChase, setPickChase] = useState(false);
  const [treatmentOptions, setTreatmentOptions] = useState<CoreTreatmentOption>();
  const [treatmentId, setTreatmentId] = useState("");
  const [heroHealingOptions, setHeroHealingOptions] = useState<CoreHeroHealingOption>();
  const [heroHealingId, setHeroHealingId] = useState("");
  const [repairOptions, setRepairOptions] = useState<CoreRepairOption>();
  const [repairId, setRepairId] = useState("");
  const [planBOpen, setPlanBOpen] = useState(false);
  const [targets, setTargets] = useState<CoreAttackTarget[]>([]);
  const [targetsLoaded, setTargetsLoaded] = useState(false);
  const [reactionTargets, setReactionTargets] = useState<CoreAttackTarget[]>([]);
  const [reactionTargetId, setReactionTargetId] = useState(
    initialTarget?.attackDifficulty ? initialTarget.id : undefined
  );
  const [attribute, setAttribute] = useState("");
  const [supportingAttribute, setSupportingAttribute] = useState<CoreSupportAttribute>("brawn");
  const [skill, setSkill] = useState("");
  const [poolModifier, setPoolModifier] = useState(0);
  const [reckless, setReckless] = useState(false);
  const [adrenalineDice, setAdrenalineDice] = useState(0);
  const [sacrificedGear, setSacrificedGear] = useState<CoreRollGear>();
  const [clearDistracted, setClearDistracted] = useState(false);
  const spendRequest = useRef<{ selection: string; id: string } | undefined>(undefined);
  const [turn, setTurn] = useState<"action" | "reaction">(initialTarget?.attackDifficulty ? "reaction" : "action");
  const [gamble, setGamble] = useState(false);
  const [dangerous, setDangerous] = useState(false);
  const [coreDifficulty, setCoreDifficulty] = useState<CoreDifficulty | "">("");
  const [allDiceOverride, setAllDice] = useState<boolean>();
  const allDice = alwaysShowAllDice || (allDiceOverride ?? diceRules.freeRoll?.allDiceByDefault ?? false);
  const visibleSides = freeRollSides(allDice, diceRules.freeRoll);
  const defaultSides = diceRules.defaultSides ?? 20;
  const [preferredSides, setSides] = useState<number>(defaultSides);
  const sides =
    mode === "dice" && !visibleSides.includes(preferredSides)
      ? visibleSides.includes(defaultSides)
        ? defaultSides
        : visibleSides[0]
      : preferredSides;
  const [customDice, setCustomDice] = useState<CustomDie[]>([]);
  const [customId, setCustomId] = useState("");
  const [rolling, setRolling] = useState(false);
  const [matchingProgress, setMatchingProgress] = useState<MatchingRollProgress>();
  const resultToken = matchingProgress?.nextToken;
  useEffect(() => onResultToken(resultToken), [resultToken, onResultToken]);
  useEffect(() => {
    if (!rolling && resultToken && closedResults.includes(resultToken)) onClose();
  }, [rolling, resultToken, closedResults, onClose]);
  const resultPanel = useRef<HTMLElement>(null);
  const hasResult = Boolean(matchingProgress);
  useEffect(() => {
    if (!hasResult || !resultHost) return;
    resultPanel.current?.scrollIntoView({ block: "nearest" });
    resultPanel.current?.focus({ preventScroll: true });
  }, [hasResult, resultHost]);
  const [protectionReceipt, setProtectionReceipt] = useState<{ token: string; status: CoreProtectionStatus }>();
  const [protectionGrants, setProtectionGrants] = useState<Record<string, number>>({});
  const protectionRead = useRef(0);
  const [applyGamble, setApplyGamble] = useState(false);
  const [applyShootingGamble, setApplyShootingGamble] = useState(false);
  const [applyDanger, setApplyDanger] = useState(false);
  const [applyAttack, setApplyAttack] = useState(false);
  const [coverMove, setCoverMove] = useState<CoverMove>();
  const [applySupportingLoss, setApplySupportingLoss] = useState(false);
  const [attackHitLimit, setAttackHitLimit] = useState<number>();
  const [combo, setCombo] = useState(0);
  const [punchReload, setPunchReload] = useState(false);
  const [weaponIndex, setWeaponIndex] = useState<number>();
  const [shootRange, setShootRange] = useState<CoreCombatRange | CoreCarefreeWeapon>();
  const [fullAuto, setFullAuto] = useState(false);
  const [secondWeaponIndex, setSecondWeaponIndex] = useState<number>();
  const [coverWeaponIndex, setCoverWeaponIndex] = useState<number>();
  const [coverRange, setCoverRange] = useState<CoreCombatRange | "carefree">();
  const [meleeAllies, setMeleeAllies] = useState<number[]>([]);
  const [nearbyAllies, setNearbyAllies] = useState<number[]>([]);
  const [damageControl, setDamageControl] = useState(0);
  const [riskFace, setRiskFace] = useState<number>();
  useEffect(() => {
    let stopped = false;
    void api<{ dice: CustomDie[] }>(`/api/rooms/${roomId}/dice`)
      .then(({ dice }) => {
        if (!stopped) setCustomDice(dice);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [roomId]);
  useEffect(() => {
    if (diceRules.matchingPool !== "directors-cut" || supporting) return;
    let stopped = false;
    void api<{
      hero: CoreRollHero | null;
      corePlanB?: boolean;
      chase?: CoreChaseRollOption;
      treatment?: CoreTreatmentOption;
      heroHealing?: CoreHeroHealingOption;
      repair?: CoreRepairOption;
      targets?: CoreAttackTarget[];
      reactionTargets?: CoreAttackTarget[];
      pendingProtection?: MatchingRollProgress;
    }>(`/api/rooms/${roomId}/rolls/core-hero`)
      .then(
        ({
          hero,
          corePlanB,
          chase,
          treatment,
          heroHealing,
          repair,
          targets: availableTargets,
          reactionTargets: availableReactions,
          pendingProtection
        }) => {
          if (stopped) return;
          setCorePlanB(Boolean(corePlanB));
          setChaseOption(chase);
          setTreatmentOptions(treatment);
          setHeroHealingOptions(heroHealing);
          setRepairOptions(repair);
          if (pendingProtection) {
            setMatchingProgress((current) => current ?? pendingProtection);
            setApplyDanger(true);
            setApplyGamble(Boolean(pendingProtection.gambleHero));
          }
          setCoreHero(
            hero
              ? {
                  ...hero,
                  attributes: [...hero.attributes].sort((a, b) => a.label.localeCompare(b.label)),
                  skills: [...hero.skills].sort((a, b) => a.label.localeCompare(b.label))
                }
              : undefined
          );
          setTargets(availableTargets ?? []);
          setReactionTargets(availableReactions ?? []);
          if (hero) {
            setAttribute((current) =>
              hero.attributes.some(({ key }) => key === current) ? current : hero.attributes[0].key
            );
            setSkill((current) => (hero.skills.some(({ key }) => key === current) ? current : hero.skills[0].key));
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!stopped) setTargetsLoaded(true);
      });
    return () => {
      stopped = true;
    };
  }, [
    roomId,
    diceRules.matchingPool,
    groupRevision,
    characterRevision,
    encounterRevision,
    supporting,
    combatRollsEnabled
  ]);
  const protectionToken = combatRollsEnabled && matchingProgress?.protection ? matchingProgress.nextToken : undefined;
  const protection =
    protectionReceipt && protectionReceipt.token === protectionToken ? protectionReceipt.status : undefined;
  async function readProtection(token: string, request?: boolean) {
    const sequence = ++protectionRead.current;
    const status = await api<CoreProtectionStatus>(`/api/rooms/${roomId}/rolls/protection`, {
      method: "POST",
      body: JSON.stringify({ token, request })
    });
    if (sequence === protectionRead.current) setProtectionReceipt({ token, status });
  }
  useEffect(() => {
    if (!protectionToken) return;
    void readProtection(protectionToken).catch(() => {});
    return () => {
      protectionRead.current += 1;
    };
  }, [roomId, protectionToken, encounterRevision]);

  async function askProtection(request: boolean) {
    if (!protectionToken) return;
    setError("");
    setRolling(true);
    try {
      await readProtection(protectionToken, request);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRolling(false);
    }
  }
  const selectedCustom = mode === "dice" && allDice ? customDice.find((die) => die.id === customId) : undefined;
  const [modifier, setModifier] = useState(0);
  const [selection, setSelection] = useState<Selection>("");
  const [saveLabel, setSaveLabel] = useState(initialSave?.label ?? diceRules.save?.types[0]?.label ?? "Save");
  const [target, setTarget] = useState(initialSave?.target ?? 10);
  const [difficulty, setDifficulty] = useState(check?.defaultDifficulty ?? 8);
  const [savePosition, setSavePosition] = useState<SavePosition>("normal");
  const [favorable, setFavorable] = useState(0);
  const [unfavorable, setUnfavorable] = useState(0);
  const [opposedMode, setOpposedMode] = useState<"" | "active" | "open">("");
  const [opposingLabel, setOpposingLabel] = useState("Opponent");
  const [opposingTarget, setOpposingTarget] = useState(10);
  const [opposingNetDice, setOpposingNetDice] = useState(0);
  const [opposingKey, setOpposingKey] = useState("");
  const [firstUse, setFirstUse] = useState("");
  const [secondUse, setSecondUse] = useState("");
  const [opposingSheets, setOpposingSheets] = useState<
    { name: string; checks: { key: string; setup: SaveRollSetup }[] }[]
  >([]);
  useEffect(() => {
    if (!opposedMode || !accountId) return;
    let active = true;
    type Opponent = {
      id: number;
      name: string;
      ownerAccountId: number | null;
      sheet: Record<string, unknown>;
      sheetDefinition?: CharacterSheetDefinition;
    };
    void api<{ characters: Opponent[]; sheetDefinition: CharacterSheetDefinition }>(`/api/rooms/${roomId}/characters`)
      .then(({ characters, sheetDefinition }) => {
        if (!active) return;
        setOpposingSheets(
          characters
            .filter((pc) => canEditCharacter({ accountId, role: isGm ? "gm" : "player" }, pc))
            .map((pc) => ({ name: pc.name, checks: opposingChecks(pc, sheetDefinition) }))
        );
      })
      .catch((cause) => {
        if (active) setError((cause as Error).message);
      });
    return () => {
      active = false;
    };
  }, [opposedMode, roomId, characterRevision, accountId, isGm]);
  const opposingSheetCheck = opposingSheets
    .flatMap((pc) => pc.checks)
    .find((check) => check.key === opposingKey)?.setup;
  const excludedUses = diceRules.save?.push?.excludedUses;
  const firstUses = excludedUses?.[initialSave?.source?.field ?? ""] ?? [];
  const secondUses = excludedUses?.[opposingSheetCheck?.source?.field ?? ""] ?? [];
  const [damagePosition, setDamagePosition] = useState<DamagePosition>("normal");
  // Visibility is one mutually exclusive choice; "public" is labeled Standard in the UI.
  const [visibility, setVisibility] = useState<RollVisibility>(
    supporting && !supporting.introduced ? "invisible" : "public"
  );
  const [error, setError] = useState("");

  const rollCount = mode === "save" ? 1 : mode === "skill" ? presetCount : count;
  const rollSides =
    mode === "save"
      ? 20
      : mode === "skill"
        ? presetSides
        : mode === "damage" && damagePosition !== "normal"
          ? damagePosition === "impaired"
            ? (diceRules.damage?.impairedSides ?? 4)
            : (diceRules.damage?.enhancedSides ?? 12)
          : sides;
  const resultSelection = count === 1 && (selection === "dh1" || selection === "dl1") ? "" : selection;
  const rollSelection = mode === "damage" && rollCount > 1 ? "kh1" : mode === "dice" ? resultSelection : "";
  const showTiers =
    mode === "skill" ||
    (mode === "dice" && !selectedCustom && !rollSelection && `${rollCount}d${rollSides}` === check?.dice);
  const limits = showTiers ? (check?.modifierLimits ?? check?.tiers?.modifierLimits) : undefined;
  // Switching from an unrestricted free roll can bring an out-of-range value.
  const rollModifier = mode === "save" ? 0 : limitDiceModifier(modifier, limits);
  const expression =
    mode === "save" && diceRules.save?.poolLabels
      ? savePoolExpression(diceRules.save.success, favorable - unfavorable - (initialSave?.activeCondition ? 1 : 0))
      : `${rollCount}d${rollSides}${rollSelection === "separate" ? "" : rollSelection}${rollModifier ? `${rollModifier > 0 ? "+" : ""}${rollModifier}` : ""}`;
  const matching = mode === "matching";
  const heroSource = supporting ? undefined : coreHero;
  const manualGmRoll = isGm && !heroSource && !supporting;
  const chase = heroSource && pickChase ? chaseOption : undefined;
  const treatment =
    heroSource && !chase && !readOnly && treatmentOptions?.targets.some(({ id }) => id === treatmentId)
      ? { sceneId: treatmentOptions.sceneId, targetId: treatmentId }
      : undefined;
  const healingTarget =
    heroSource && !chase && !treatment && !readOnly
      ? heroHealingOptions?.targets.find(({ id, condition }) => `${id}:${condition}` === heroHealingId)
      : undefined;
  const heroHealing =
    heroHealingOptions && healingTarget
      ? { sceneId: heroHealingOptions.sceneId, targetId: healingTarget.id, condition: healingTarget.condition }
      : undefined;
  const repairTarget =
    heroSource && !chase && !treatment && !heroHealing && !readOnly
      ? repairOptions?.targets.find(({ kind, id }) => `${kind}:${id}` === repairId)
      : undefined;
  const repair =
    repairOptions && repairTarget
      ? { sceneId: repairOptions.sceneId, target: { kind: repairTarget.kind, id: repairTarget.id } }
      : undefined;
  const timeOutRoll = treatment || heroHealing || repair;
  const rollAttribute = healingTarget?.attribute ?? (timeOutRoll ? "focus" : (chase?.special?.attribute ?? attribute));
  const rollSkill = treatment || heroHealing ? "heal" : repair ? "fix" : (chase?.special?.skill ?? skill);
  const encounterTarget =
    combatRollsEnabled &&
    !chase &&
    !timeOutRoll &&
    heroSource &&
    (turn === "reaction"
      ? reactionTargets.find(({ id }) => id === reactionTargetId)
      : targets.find(({ id }) => id === initialTarget?.id));
  const targetId = encounterTarget ? encounterTarget.id : undefined;
  const missingAttackTarget = Boolean(
    combatRollsEnabled &&
    initialTarget &&
    (turn === "action" || reactionTargetId === initialTarget.id) &&
    !chase &&
    !timeOutRoll &&
    !encounterTarget
  );
  const linkedReaction = Boolean(targetId && turn === "reaction");
  const enemyAttackDifficulty = linkedReaction && encounterTarget ? encounterTarget.attackDifficulty : undefined;
  const combatCover = targetId ? heroSource?.combatCover : undefined;
  const automaticCover = linkedReaction && combatCover?.level === "total";
  const coverDice = combatCover ? coreCoverModifier(combatCover.level, linkedReaction) : 0;
  const availableAdrenaline = heroSource?.adrenaline ?? 0;
  const canClearDistracted =
    rollAttribute === "focus" &&
    availableAdrenaline >= 2 &&
    heroSource?.attributes.some((stat) => stat.key === rollAttribute && stat.condition === "Distracted");
  const clearOnRoll = Boolean(canClearDistracted && clearDistracted);
  const maxAdrenalineDice = availableAdrenaline - (clearOnRoll ? 2 : 0);
  const bonusDice = Math.min(adrenalineDice, maxAdrenalineDice);
  const gear = !readOnly ? heroSource?.gear : undefined;
  const sacrifice = gear?.find(({ index, label }) => index === sacrificedGear?.index && label === sacrificedGear.label);
  const weapons = targetId && turn === "action" && rollSkill === "shoot" ? heroSource?.weapons : undefined;
  const weapon = weapons?.find(({ index }) => index === weaponIndex);
  const dryWeapon = weapon && ("shots" in weapon.ammo ? weapon.ammo.shots === 0 : !weapon.ammo.loaded);
  const shotRange = weapon ? CORE_COMBAT_RANGES.find((range) => range === shootRange) : undefined;
  const carefree = weapon ? CORE_CAREFREE_WEAPONS.find((mode) => mode === shootRange) : undefined;
  const effectiveRange = carefree ? "medium" : shotRange;
  const shotAdjustment = weapon ? coreShotRange(weapon, shotRange, carefree) : undefined;
  const mayUseFullAuto = Boolean(weapon && effectiveRange && coreMayUseFullAuto(weapon, effectiveRange, carefree));
  const coveringWeapons = heroSource?.coveringFire?.available
    ? weapons?.filter(
        (item) =>
          item.index !== weapon?.index &&
          (effectiveRange
            ? coreMayUseFullAuto(item, effectiveRange, carefree)
            : item.fullAutoRanges.length > 0 || coreMayUseFullAuto(item, "medium", "one-handed")) &&
          "loaded" in item.ammo &&
          item.ammo.loaded &&
          (!weapon || (!weapon.bulky && !item.bulky && carefree !== "two-handed"))
      )
    : undefined;
  const coverWeapon = coveringWeapons?.find(({ index }) => index === coverWeaponIndex);
  const coverCarefree = Boolean(!weapon && coverRange === "carefree");
  const selectedCoverRange = coverWeapon
    ? (effectiveRange ??
      (coverCarefree && coreMayUseFullAuto(coverWeapon, "medium", "one-handed")
        ? "medium"
        : coverRange && coverRange !== "carefree" && coverWeapon.fullAutoRanges.includes(coverRange)
          ? coverRange
          : undefined))
    : undefined;
  const coverOnly = Boolean(coverWeapon && !weapon);
  const needsDifficulty = matching && !linkedReaction && !chase && !timeOutRoll && !coverOnly && !coreDifficulty;
  const selectedRange = !coverWeapon && fullAuto && mayUseFullAuto ? effectiveRange : undefined;
  const secondWeapons =
    selectedRange && !weapon?.bulky && carefree !== "two-handed"
      ? weapons?.filter(
          (item) =>
            item.index !== weapon?.index &&
            !item.bulky &&
            "loaded" in item.ammo &&
            item.ammo.loaded &&
            coreMayUseFullAuto(item, selectedRange, carefree)
        )
      : undefined;
  const secondWeapon = secondWeapons?.find(({ index }) => index === secondWeaponIndex);
  const shootingAllies = weapon ? (combatCover?.allies ?? []) : [];
  const explosiveShot = Boolean(weapon?.explosive || secondWeapon?.explosive);
  const shootingRisk = {
    melee: shootingAllies.filter(({ id }) => meleeAllies.includes(id)).map(({ id }) => id),
    nearby: explosiveShot ? shootingAllies.filter(({ id }) => nearbyAllies.includes(id)).map(({ id }) => id) : []
  };
  const fullAutoDice = selectedRange ? (secondWeapon ? 2 : 1) : 0;
  const rangeDice = shotAdjustment ? shotAdjustment.modifier : 0;
  const savedAim = heroSource?.aim;
  const aimWaiting = Boolean(targetId && turn === "action" && savedAim?.target && !savedAim.ready);
  const aimDice =
    savedAim?.ready &&
    savedAim.target?.id === targetId &&
    [weapon, secondWeapon].some(
      (item) => item?.accurate && item.index === savedAim.weapon?.index && item.label === savedAim.weapon.label
    )
      ? 1
      : 0;
  const pendingCoverDice = linkedReaction ? (heroSource?.coveringFire?.reactionDice ?? 0) : 0;
  const targetDice =
    encounterTarget && !linkedReaction && !coverOnly
      ? coreTargetDiceModifier(encounterTarget, rollSkill === "shoot", explosiveShot)
      : 0;
  const heroPool = heroSource
    ? coreHeroPool(
        heroSource,
        rollAttribute,
        rollSkill,
        poolModifier +
          (chase?.modifier ?? 0) +
          (healingTarget?.modifier ?? 0) +
          Number(Boolean(sacrifice)) +
          fullAutoDice +
          rangeDice +
          aimDice +
          coverDice +
          targetDice,
        reckless,
        bonusDice,
        clearOnRoll,
        chase?.ignoresNervous
      )
    : undefined;
  const matchingCount = supporting?.attributes[supportingAttribute] ?? heroPool?.count ?? poolCount;
  const invalidPool = supporting
    ? false
    : heroSource
      ? !heroPool || !Number.isInteger(poolModifier) || Math.abs(poolModifier) > 20
      : !Number.isInteger(poolCount) || poolCount < 2 || poolCount > 9;
  const baseAssessment =
    matchingProgress?.assessment ??
    (matchingProgress && !matchingProgress.chase && coreDifficulty
      ? assessCoreDifficulty(matchingProgress, coreDifficulty)
      : undefined);
  const assessment = baseAssessment ? applyCoreProtection(baseAssessment, protection?.received ?? 0) : undefined;
  const canApplySupportingLoss = Boolean(
    matchingProgress?.supporting && assessment && assessment.met < assessment.required
  );
  const danger =
    matchingProgress?.dangerous && assessment && (combatRollsEnabled || !matchingProgress.encounterReaction)
      ? assessCoreDanger(assessment)
      : undefined;
  const gritPrevented = Math.min(damageControl, danger?.maxDamageControl ?? 0);
  const grants = (protection?.targets ?? []).flatMap(({ id, cost }) =>
    protectionGrants[id] ? [{ id, count: protectionGrants[id], cost }] : []
  );
  const protectionSpent = grants.reduce((total, grant) => total + grant.count * grant.cost, 0);
  const remainingSuccesses = assessment
    ? coreSuccessValueLabel(assessment.remainingValue - gritPrevented - protectionSpent)
    : [];
  const dangerLoss = danger?.grit === "all-remaining" ? danger.grit : (danger?.grit ?? 0) - gritPrevented;
  const attackTarget = combatRollsEnabled ? matchingProgress?.attackTarget : undefined;
  const attackJackpot = Boolean(attackTarget && matchingProgress?.successes.some(({ count }) => count >= 6));
  const counterattack = Boolean(matchingProgress?.encounterReaction);
  const counterBudget = baseAssessment ? coreCounterattackValue(baseAssessment) : 0;
  const canAttack = Boolean(attackTarget && !attackJackpot && (!counterattack || counterBudget > protectionSpent));
  const defenseDifficulty = attackTarget?.defenseDifficulty;
  const coverDifficulty = applyAttack ? defenseDifficulty : (baseAssessment?.difficulty ?? defenseDifficulty);
  const coverAssessment =
    matchingProgress?.coverMove && coverDifficulty
      ? assessCoreDifficulty(matchingProgress, coverDifficulty)
      : undefined;
  const coverBudget =
    coverAssessment && !coverAssessment.jackpot && coverAssessment.met === coverAssessment.required
      ? coverAssessment.remainingValue
      : 0;
  const coverCost = coverMove ? coreCoverMoveCost(coverMove.level, coverMove.recipients.length) : 0;
  const selectedCoverMove = coverCost <= coverBudget ? coverMove : undefined;
  const attackValue =
    matchingProgress && canAttack
      ? counterattack
        ? counterBudget - protectionSpent
        : coreSuccessValue(matchingProgress) - (selectedCoverMove ? coverCost : 0)
      : 0;
  const maxHits = defenseDifficulty ? Math.min(27, Math.floor(attackValue / coreDifficultyCost(defenseDifficulty))) : 0;
  const hitLimit = attackHitLimit !== undefined && attackHitLimit < maxHits ? attackHitLimit : undefined;
  const comboMax = maxHits > 0 && applyAttack && matchingProgress?.combatFeats?.combo ? availableAdrenaline : 0;
  const comboSpend = Math.min(combo, comboMax);
  const canPunchReload = Boolean(
    combatRollsEnabled &&
    matchingProgress?.combatFeats?.punchReload &&
    assessment &&
    assessment.met < assessment.required &&
    availableAdrenaline < 6
  );
  const meleeGamble = combatRollsEnabled ? (matchingProgress?.shootingGamble?.melee ?? []) : [];
  const blastGamble =
    combatRollsEnabled && applyGamble && matchingProgress?.gambleHero
      ? (matchingProgress.shootingGamble?.nearby ?? [])
      : [];
  const gambleAllies = [...new Set([...meleeGamble, ...blastGamble])];

  async function roll(move?: MatchingRollMove, aim = false) {
    if (mode === "save" && opposedMode && opposingKey && !opposingSheetCheck) {
      setError("The opposing sheet rating is unavailable. Select another check.");
      return;
    }
    if (mode === "dice" && !selectedCustom && !sides) return;
    if (!move && !aim && needsDifficulty) return;
    const useAdrenaline = !coverOnly && !aim && !automaticCover && (bonusDice > 0 || clearOnRoll);
    let spendDetails: { dice: number; clearDistracted: boolean; expected: number; requestId: string } | undefined;
    let sacrificeDetails: (CoreRollGear & { requestId: string }) | undefined;
    let shot:
      | (CoreRollGear & {
          requestId: string;
          range?: CoreCombatRange;
          carefree?: CoreCarefreeWeapon;
          fullAutoRange?: CoreCombatRange;
          second?: CoreRollGear;
        })
      | undefined;
    let coveringFire: (CoreRollGear & { requestId: string; range: CoreCombatRange; carefree?: boolean }) | undefined;
    let reactionRequestId: string | undefined;
    let aimWeapon: (CoreRollGear & { requestId: string }) | undefined;
    if (!move && matching && heroSource && (useAdrenaline || sacrifice || weapon || coverWeapon || linkedReaction)) {
      const selection = JSON.stringify([
        heroSource.id,
        rollAttribute,
        rollSkill,
        poolModifier,
        reckless,
        turn,
        gamble,
        dangerous,
        coreDifficulty,
        visibility,
        bonusDice,
        clearOnRoll,
        availableAdrenaline,
        targetId,
        chase,
        treatment,
        heroHealing,
        repair,
        sacrifice,
        weapon,
        shotRange,
        carefree,
        selectedRange,
        secondWeapon,
        coverWeapon,
        selectedCoverRange,
        coverCarefree,
        aim,
        shootingRisk
      ]);
      if (spendRequest.current?.selection !== selection) spendRequest.current = { selection, id: crypto.randomUUID() };
      const requestId = spendRequest.current.id;
      if (useAdrenaline)
        spendDetails = { dice: bonusDice, clearDistracted: clearOnRoll, expected: availableAdrenaline, requestId };
      if (sacrifice && !coverOnly && !aim && !automaticCover) sacrificeDetails = { ...sacrifice, requestId };
      if (weapon && aim) aimWeapon = { index: weapon.index, label: weapon.label, requestId };
      if (weapon && !aim)
        shot = {
          index: weapon.index,
          label: weapon.label,
          requestId,
          range: shotRange,
          carefree,
          fullAutoRange: selectedRange,
          second: secondWeapon && { index: secondWeapon.index, label: secondWeapon.label }
        };
      if (!aim && coverWeapon && selectedCoverRange)
        coveringFire = {
          index: coverWeapon.index,
          label: coverWeapon.label,
          requestId,
          range: selectedCoverRange,
          carefree: coverCarefree || undefined
        };
      if (linkedReaction) reactionRequestId = requestId;
    }
    const request = move
      ? {
          matchingFollowUp: {
            token: matchingProgress?.nextToken,
            move,
            riskFace: move === "reroll" ? riskFace : undefined
          }
        }
      : {
          expression: selectedCustom || matching ? undefined : expression,
          customDie: selectedCustom?.id,
          resultMode: rollSelection && (selectedCustom || rollSelection === "separate") ? rollSelection : undefined,
          count: matching && !heroSource && !supporting ? poolCount : selectedCustom ? count : undefined,
          matchingPool: matching
            ? {
                turn: timeOutRoll ? "action" : (chase?.turn ?? turn),
                gamble,
                dangerous: linkedReaction || chase || timeOutRoll ? undefined : dangerous,
                targetId,
                shootingRisk:
                  shot && (shootingRisk.melee.length || shootingRisk.nearby.length) ? shootingRisk : undefined,
                chaseId: chase?.id,
                chaseActionTurn: chase?.actionTurn,
                chaseSpecialId: chase?.special?.id,
                treatment,
                heroHealing,
                repair,
                supporting: supporting ? { id: supporting.id, attribute: supportingAttribute } : undefined,
                difficulty: linkedReaction || chase || timeOutRoll ? undefined : coreDifficulty || undefined,
                hero: heroSource
                  ? {
                      id: heroSource.id,
                      attribute: rollAttribute,
                      skill: rollSkill,
                      modifier: poolModifier,
                      reckless,
                      adrenaline: spendDetails,
                      sacrifice: sacrificeDetails,
                      shot,
                      coveringFire,
                      aimWeapon,
                      reactionRequestId
                    }
                  : undefined
              }
            : undefined,
          private: !chase && !timeOutRoll && visibility !== "public",
          invisible: !chase && !timeOutRoll && visibility === "invisible",
          save:
            mode === "save"
              ? {
                  target,
                  label: saveLabel,
                  position: savePosition,
                  source: initialSave?.source && {
                    ...initialSave.source,
                    use: firstUses.includes(firstUse) ? firstUse : undefined
                  },
                  opposition:
                    diceRules.save?.opposedBest && opposedMode
                      ? {
                          mode: opposedMode,
                          label: opposingSheetCheck?.label ?? opposingLabel,
                          target: opposingSheetCheck?.target ?? opposingTarget,
                          source: opposingSheetCheck?.source && {
                            ...opposingSheetCheck.source,
                            use: secondUses.includes(secondUse) ? secondUse : undefined
                          },
                          netDice: opposingNetDice
                        }
                      : undefined,
                  pool: diceRules.save?.poolLabels ? { favorable, unfavorable } : undefined
                }
              : undefined,
          check:
            mode === "skill"
              ? {
                  difficulty: fixed && check ? check.defaultDifficulty : difficulty,
                  label: check?.label ?? "Skill check"
                }
              : undefined
        };
    setError("");
    setRolling(true);
    try {
      const response = await api<{
        message: ChatMessage;
        matchingProgress?: MatchingRollProgress;
        diceAnimations?: DicePresentation[];
      }>(`/api/rooms/${roomId}/rolls`, {
        method: "POST",
        body: JSON.stringify(request)
      });
      const progress = response.matchingProgress;
      setMatchingProgress(progress);
      setCoverMove(undefined);
      if (!move) {
        setApplyGamble(Boolean(progress?.gambleHero) && visibility === "public");
        setApplyShootingGamble(Boolean(progress?.shootingGamble) && visibility === "public");
        setApplyDanger(Boolean(progress?.dangerHero) && visibility === "public");
        setApplyAttack(Boolean(progress?.attackTarget && !progress.encounterReaction) && visibility === "public");
        setApplySupportingLoss(false);
        setCombo(0);
        setPunchReload(false);
      }
      setDamageControl(0);
      setRiskFace(progress?.successes.length === 1 ? progress.successes[0].face : undefined);
      onRolled(response.message, Boolean(progress), progress ? response.diceAnimations?.at(-1) : undefined);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRolling(false);
    }
  }

  async function moveToCover(move?: CoverMove) {
    if (!move || !targetId || combatCover?.actionTurn === undefined) return;
    setError("");
    setRolling(true);
    try {
      const { cover } = await api<{ cover: CoreCoverOptions }>(`/api/rooms/${roomId}/rolls/core-cover`, {
        method: "POST",
        body: JSON.stringify({
          targetId,
          actionTurn: combatCover.actionTurn,
          recipientId: move.recipients[0],
          level: move.level
        })
      });
      setCoreHero((hero) => hero && { ...hero, combatCover: cover });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRolling(false);
    }
  }

  async function keepMatchingRoll() {
    if (!matchingProgress?.nextToken) return onClose();
    setError("");
    setRolling(true);
    try {
      const kept = await api<{ message: ChatMessage } | undefined>(`/api/rooms/${roomId}/rolls/keep`, {
        method: "POST",
        body: JSON.stringify({
          token: matchingProgress.nextToken,
          difficulty:
            counterattack ||
            matchingProgress.chase ||
            matchingProgress.treatment ||
            matchingProgress.heroHealing ||
            matchingProgress.repair ||
            matchingProgress.supporting
              ? undefined
              : coreDifficulty || undefined,
          applyGamble: Boolean(matchingProgress.gambleHero && matchingProgress.snakeEyes && applyGamble),
          applyShootingGamble: Boolean(matchingProgress.snakeEyes && gambleAllies.length && applyShootingGamble),
          applyDanger: Boolean(matchingProgress.dangerHero && dangerLoss && applyDanger),
          damageControl: gritPrevented || undefined,
          protect: grants.length ? grants.map(({ id, count }) => ({ id, count })) : undefined,
          applyAttack: canAttack && applyAttack,
          attackHitLimit: canAttack && applyAttack ? hitLimit : undefined,
          combo: comboSpend || undefined,
          coverMove: selectedCoverMove,
          punchReload: canPunchReload && punchReload ? true : undefined,
          supportingLoss: canApplySupportingLoss && applySupportingLoss ? true : undefined
        })
      });
      if (kept) onRolled(kept.message);
      else onClose();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRolling(false);
    }
  }

  const difficultyField = (
    <label>
      Difficulty
      <select
        value={coreDifficulty}
        onChange={(event) => {
          setCoreDifficulty(event.target.value as CoreDifficulty | "");
          setDamageControl(0);
        }}
      >
        <option value="">Choose a difficulty</option>
        {CORE_DIFFICULTIES.map((option) => (
          <option key={option} value={option}>
            {coreDifficultyLabel(option)} · {difficultyReminders[option]}
          </option>
        ))}
      </select>
    </label>
  );

  const planB = corePlanB && matching && (
    <>
      <button
        type="button"
        className="secondary-button"
        aria-expanded={planBOpen}
        onClick={() => setPlanBOpen(!planBOpen)}
      >
        {planBOpen ? "Close Plan B" : "Open Plan B"}
      </button>
      {planBOpen && (
        <CorePlanBPanel roomId={roomId} refresh={groupRevision} actorRefresh={characterRevision} readOnly={readOnly} />
      )}
    </>
  );

  function ruleButton(topic: DiceRule) {
    const label = `Read ${diceRuleTitles[topic]}`;
    return (
      <button
        id={`dice-rule-${topic}`}
        type="button"
        className="dice-rules-icon"
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        onClick={() => {
          returnToRule.current = topic;
          setRuleTopic(topic);
        }}
      >
        <BookOpen aria-hidden="true" />
      </button>
    );
  }

  if (ruleTopic) {
    const excerpt = (heading: string) => findRuleExcerpt(ruleReference ?? "", heading);
    let markdown: string;
    switch (ruleTopic) {
      case "reckless":
        markdown =
          /^- \*\*You want to go all out:\*\* (.+)$/m.exec(excerpt("Gamble"))?.[1] ??
          "Choose to act recklessly for +1 die. That makes the roll a Gamble. Resolve any re-rolls first, then lose 1 Grit for each 1 in the final pool.";
        break;
      case "gamble":
        markdown =
          [excerpt("Gamble").replace(/^## Gamble\s*/i, ""), excerpt("Snake Eyes")].filter(Boolean).join("\n\n") ||
          "A Gamble can be an Action or Reaction Roll. Resolve re-rolls and All In first, then lose 1 Grit per 1 in the final pool.";
        break;
      case "dangerous":
        markdown =
          [excerpt("Dangerous Rolls").replace(/^## Dangerous Rolls\s*/i, ""), excerpt("Damage Control")]
            .filter(Boolean)
            .join("\n\n") ||
          "If a Dangerous Roll fails, lose 1 Grit on Basic, 3 on Critical, 9 on Extreme, or all remaining Grit on Impossible. Smaller successes can prevent some loss through Damage Control, except on Impossible rolls.";
        break;
      case "reroll":
      case "free-reroll":
        markdown =
          excerpt(diceRuleTitles[ruleTopic]).replace(/^### (?:Free )?Re-roll\s*/i, "") || rerollHelp[ruleTopic];
        break;
      case "rolling": {
        const sections = diceRules.matchingPool
          ? [
              "Action Rolls",
              "Reaction Rolls",
              "Dice Pool",
              "Roll Difficulty",
              "Success",
              "Re-roll",
              "Free Re-roll",
              "All In"
            ]
              .map(excerpt)
              .filter((text, index, all) => text && all.indexOf(text) === index)
              .join("\n\n")
          : "";
        markdown = sections || excerpt(rollRulesQuery);
        break;
      }
    }
    const closeRules = () => setRuleTopic(undefined);
    return (
      <Modal title={diceRuleTitles[ruleTopic]} onClose={closeRules} showEyebrow={false} wide>
        <div className="dice-builder" ref={rulePopup} tabIndex={-1}>
          {ruleReference === undefined && ruleTopic !== "reckless" ? (
            <p role="status">Loading rules…</p>
          ) : markdown ? (
            <div className="dice-rule-reading">
              <RulesMarkdown markdown={markdown} idPrefix="dice-rule-popup" roomId={roomId} isGm={isGm} />
            </div>
          ) : (
            <p>The table’s rolling rules are currently unavailable.</p>
          )}
          <button type="button" className="secondary-button" onClick={closeRules}>
            Back to roll
          </button>
        </div>
      </Modal>
    );
  }

  if (matchingProgress) {
    const { successes, label, pool, snakeEyes, improved, lostFace } = matchingProgress;
    const moves = protection?.requested || protection?.received ? [] : matchingProgress.moves;
    const noSuccessToRisk = successes.length === 0 && moves.includes("free-reroll");
    const displayedMoves: MatchingRollMove[] = noSuccessToRisk ? ["reroll", ...moves] : moves;
    const resultTitle =
      !matchingProgress.treatment &&
      !matchingProgress.heroHealing &&
      !matchingProgress.repair &&
      (matchingProgress.encounterReaction || (matchingProgress.chase?.turn ?? turn) === "reaction")
        ? "Reaction Roll"
        : "Action Roll";
    if (!resultHost) return null;
    return createPortal(
      <section className="chat-roll-follow-up dice-builder" aria-label={resultTitle} ref={resultPanel} tabIndex={-1}>
        <header className="chat-roll-header">
          <h3>{resultTitle}</h3>
          <RollDeadline expiresAt={matchingProgress.expiresAt} />
          <button
            type="button"
            className="chat-roll-close"
            aria-label="Dismiss roll controls"
            title="Dismiss roll controls"
            disabled={rolling}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </header>
        <div role="status">
          <MatchingResultHeading rule="conversion">{label}</MatchingResultHeading>
          <MatchingDiceFaces pool={pool} successes={successes} />
          {matchingProgress.gamble && <p>Gamble: {snakeEyes} Snake Eyes</p>}
          {lostFace !== undefined && <p>Lost the success on {lostFace}s.</p>}
          {improved === false && !lostFace && <p>The roll did not improve.</p>}
        </div>
        {matchingProgress.chase && (
          <p>
            Chase · Turn {matchingProgress.chase.actionTurn}
            {matchingProgress.chase.special && ` · ${matchingProgress.chase.special}`}
          </p>
        )}
        {matchingProgress.treatment && (
          <p>Treat {matchingProgress.treatment.name} · Keeping this roll spends one Time-Out action.</p>
        )}
        {matchingProgress.heroHealing && (
          <p>
            Heal {matchingProgress.heroHealing.name} · {matchingProgress.heroHealing.condition} · Keeping this roll
            spends one Time-Out action.
          </p>
        )}
        {matchingProgress.repair && (
          <p>Repair {matchingProgress.repair.name} · Keeping this roll spends one Time-Out action.</p>
        )}
        {matchingProgress.supporting && <p>{matchingProgress.supporting.name} · Supporting Character</p>}
        {!matchingProgress.assessment && !matchingProgress.chase && !matchingProgress.supporting && difficultyField}
        {canApplySupportingLoss && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={applySupportingLoss}
              onChange={(event) => setApplySupportingLoss(event.target.checked)}
            />
            Apply 1 Grit loss when keeping the result
          </label>
        )}
        {assessment && (
          <div role="status">
            <MatchingResultHeading rule="extra">
              {coreDifficultyLabel(assessment.difficulty)} · {assessment.label}
            </MatchingResultHeading>
            {assessment.jackpot && <p>Take the Director’s role for this turn.</p>}
            {!matchingProgress.repair && remainingSuccesses.length > 0 && (
              <p>Available successes: {remainingSuccesses.join(" + ")}</p>
            )}
          </div>
        )}
        {protection && protection.received > 0 && (
          <p role="status">
            {protection.received === 1
              ? "An ally covered one requirement."
              : `Allies covered ${protection.received} requirements.`}
          </p>
        )}
        {protection?.requested && protection.unmet > 0 && (
          <p role="status">
            {protection.open ? "Waiting for an ally to protect you." : "The Reaction Turn closed. Keep your result."}
          </p>
        )}
        {!readOnly && protection?.open && protection.unmet > 0 && (
          <button
            className="secondary-button"
            type="button"
            disabled={rolling}
            onClick={() => void askProtection(!protection.requested)}
          >
            {protection.requested ? "Withdraw protection request" : "Ask for protection"}
          </button>
        )}
        {!readOnly && protection?.targets.length ? (
          <fieldset>
            <legend>Protect a Friend</legend>
            {protection.targets.map((target) => {
              const selected = protectionGrants[target.id] ?? 0;
              const capacity = Math.min(
                target.unmet,
                Math.floor((counterBudget - protectionSpent + selected * target.cost) / target.cost)
              );
              return (
                <label key={target.id}>
                  Protect {target.name}
                  <select
                    value={selected}
                    disabled={rolling}
                    onChange={(event) =>
                      setProtectionGrants({ ...protectionGrants, [target.id]: Number(event.target.value) })
                    }
                  >
                    <option value={0}>Save successes</option>
                    {Array.from({ length: Math.max(selected, capacity, 0) }, (_, index) => index + 1).map((count) => (
                      <option key={count} value={count}>
                        {count} {count === 1 ? "requirement" : "requirements"}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {danger && danger.grit !== 0 && (
          <>
            <p role="status">
              Dangerous Roll: {dangerLoss === "all-remaining" ? "lose all remaining Grit" : `${dangerLoss} Grit loss`}
            </p>
            {danger.maxDamageControl > 0 && (
              <label>
                Damage Control
                <select
                  value={gritPrevented}
                  onChange={(event) => setDamageControl(Number(event.target.value))}
                  disabled={rolling}
                >
                  <option value={0}>Keep smaller successes</option>
                  {Array.from({ length: danger.maxDamageControl }, (_, index) => index + 1).map((grit) => (
                    <option key={grit} value={grit}>
                      Prevent {grit} Grit loss
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!matchingProgress.chase && matchingProgress.dangerHero && dangerLoss !== 0 && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={applyDanger}
                  onChange={(event) => setApplyDanger(event.target.checked)}
                  disabled={rolling}
                />
                Apply Dangerous Roll loss to {matchingProgress.dangerHero} when keeping the result
              </label>
            )}
          </>
        )}
        {moves.includes("reroll") && successes.length > 1 && (
          <label>
            Success to risk
            <select value={riskFace ?? ""} onChange={(event) => setRiskFace(Number(event.target.value) || undefined)}>
              <option value="">Choose a success</option>
              {successes.map(({ face, level }) => (
                <option key={face} value={face}>
                  {level} ({face}s)
                </option>
              ))}
            </select>
          </label>
        )}
        {!matchingProgress.chase && matchingProgress.gambleHero && snakeEyes > 0 && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={applyGamble}
              onChange={(event) => setApplyGamble(event.target.checked)}
              disabled={rolling}
            />
            Apply Gamble to {matchingProgress.gambleHero} when keeping the result
          </label>
        )}
        {gambleAllies.length > 0 && snakeEyes > 0 && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={applyShootingGamble}
              onChange={(event) => setApplyShootingGamble(event.target.checked)}
              disabled={rolling}
            />
            Apply the shooting Gamble to {gambleAllies.join(", ")} when keeping the result
          </label>
        )}
        {canPunchReload && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={punchReload}
              onChange={(event) => setPunchReload(event.target.checked)}
              disabled={rolling}
            />
            Use Punch Reload for 1 Adrenaline (Quick Action, once per combat)
          </label>
        )}
        {attackTarget && (canAttack || attackJackpot) && (
          <>
            {attackJackpot ? (
              <p>Jackpot against {attackTarget.name}. Describe the outcome with the Director.</p>
            ) : (
              <>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={applyAttack}
                    onChange={(event) => setApplyAttack(event.target.checked)}
                    disabled={rolling}
                  />
                  {counterattack ? "Counterattack" : "Apply attack against"} {attackTarget.name} when keeping the result
                </label>
                {applyAttack && defenseDifficulty && (
                  <HitLimitPicker
                    defense={defenseDifficulty}
                    maximum={maxHits}
                    limit={hitLimit}
                    busy={rolling}
                    onLimit={setAttackHitLimit}
                  />
                )}
                {comboMax > 0 && (
                  <label>
                    Combo Adrenaline
                    <select
                      value={comboSpend}
                      onChange={(event) => setCombo(Number(event.target.value))}
                      disabled={rolling}
                    >
                      <option value={0}>Save Adrenaline</option>
                      {Array.from({ length: comboMax }, (_, index) => index + 1).map((cost) => (
                        <option key={cost} value={cost}>
                          Spend {cost} for up to {cost} extra Grit
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
          </>
        )}
        {combatRollsEnabled && heroSource && matchingProgress.coverMove && (
          <CoreCoverChooser
            key={matchingProgress.nextToken}
            cover={matchingProgress.coverMove.options}
            heroId={heroSource.id}
            budget={coverBudget}
            selectedMove={selectedCoverMove}
            busy={rolling}
            onMove={setCoverMove}
          />
        )}
        {error && <p className="form-error">{error}</p>}
        {planB}
        {displayedMoves.map((move) => {
          const disabledReason =
            move === "reroll" && !riskFace
              ? noSuccessToRisk
                ? "Requires at least one success"
                : "Choose a success to risk"
              : undefined;
          const hint = move === "reroll" && !disabledReason ? rerollHelp.reroll : undefined;
          const helpId = `dice-move-help-${move}`;
          return (
            <div key={move} className="dice-matching-move">
              <div className="dice-rule-option">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={rolling || Boolean(disabledReason)}
                  aria-label={disabledReason ? matchingMoveLabels[move] : undefined}
                  aria-describedby={hint || disabledReason ? helpId : undefined}
                  onClick={() => void roll(move)}
                >
                  {matchingMoveLabels[move]}
                  {disabledReason && <small id={helpId}>{disabledReason}</small>}
                </button>
                {move !== "all-in" && ruleButton(move)}
              </div>
              {hint && (
                <p id={helpId} className="system-dice-note">
                  {hint}
                </p>
              )}
            </div>
          );
        })}
        <button
          className="primary-button"
          disabled={rolling || protectionSpent > counterBudget}
          onClick={() => void keepMatchingRoll()}
        >
          {protection?.requested && protection.unmet > 0 ? "Keep without more protection" : "Keep result"}
        </button>
      </section>,
      resultHost
    );
  }

  const alternateModes: RollMode[] = [
    ...(fixed ? ["skill" as const] : []),
    ...(!diceRules.matchingPool ? ["dice" as const] : []),
    ...(diceRules.save ? ["save" as const] : []),
    ...(check && !fixed ? ["skill" as const] : []),
    ...(diceRules.damage ? ["damage" as const] : [])
  ];
  const currentTurn = timeOutRoll ? "action" : (chase?.turn ?? turn);
  const showDangerous = !timeOutRoll && !chase && !linkedReaction;
  const recklessGamble = Boolean(heroSource && reckless);
  const diceSettings = preferences && onPreferences && (
    <DiceThemePicker
      triggerLabel="Dice settings"
      value={preferences.theme === "custom" ? undefined : preferences.theme}
      roomTheme={theme}
      presentation={presentation}
      saving={savingDiceTheme}
      onChange={async (theme) => {
        if (savingDiceTheme || preferences.theme === theme) return;
        if (readOnly) {
          onPreferences({ ...preferences, theme });
          return;
        }
        setSavingDiceTheme(true);
        setError("");
        try {
          const response = await api<{ preferences: DicePreferences }>("/api/me/dice", {
            method: "PATCH",
            body: JSON.stringify({ theme })
          });
          onPreferences(response.preferences);
        } catch (cause) {
          setError((cause as Error).message);
        } finally {
          setSavingDiceTheme(false);
        }
      }}
    />
  );
  const allDiceToggle = mode === "dice" && !supporting && !alwaysShowAllDice && (
    <label className="dice-all-toggle">
      All dice
      <span className="toggle-control">
        <input type="checkbox" role="switch" checked={allDice} onChange={(event) => setAllDice(event.target.checked)} />
        <span aria-hidden="true" />
      </span>
    </label>
  );
  return (
    <Modal
      title={
        supporting
          ? `Roll for ${supporting.name}`
          : diceRules.matchingPool && mode === "dice"
            ? "Free Roll"
            : "Roll dice"
      }
      onClose={onClose}
      showEyebrow={false}
      sidePanel={characterFeats && <DiceFeats key={characterFeats.characterId} {...characterFeats} />}
      titleAction={ruleButton("rolling")}
      headerAction={
        !supporting &&
        diceRules.matchingPool && (
          <div className="dice-mode-controls">
            {allDiceToggle}
            <button
              type="button"
              className="dice-variant-button"
              onClick={() => {
                setMode(mode === "dice" ? "matching" : "dice");
              }}
            >
              {mode === "dice" ? "Back to roller" : "Free Roll"}
            </button>
            {diceSettings}
          </div>
        )
      }
    >
      <div className="dice-builder">
        {!supporting && alternateModes.length > 0 && (
          <div className="dice-mode-controls">
            <div className="dice-mode-row" aria-label="Roll type">
              {alternateModes.map((item) => (
                <button
                  key={item}
                  className={mode === item ? "selected" : ""}
                  aria-pressed={mode === item}
                  onClick={() => {
                    setMode(item);
                  }}
                >
                  {item === "dice"
                    ? "Free roll"
                    : item === "save"
                      ? "Save"
                      : item === "skill"
                        ? fixed && check
                          ? check.label
                          : "Skill check"
                        : "Damage"}
                </button>
              ))}
            </div>
            {!diceRules.matchingPool && diceSettings}
            {!diceRules.matchingPool && allDiceToggle}
          </div>
        )}

        {!supporting && !diceRules.matchingPool && diceRules.rollHint && (
          <p className="system-dice-note">{diceRules.rollHint}</p>
        )}
        {showTiers && check?.results && (
          <dl className="dice-tiers" aria-label="Roll outcomes">
            {check.results.map((r, i) => (
              <div key={i}>
                <dt>
                  {r.source === "natural" ? "Natural " : ""}
                  {r.equalsField ??
                    r.equals ??
                    (r.min != null && r.max != null
                      ? r.min + "\u2013" + r.max
                      : r.min != null
                        ? r.min + "+"
                        : r.max != null
                          ? r.max + "\u2212"
                          : "Otherwise")}
                </dt>
                <dd>{r.label}</dd>
              </div>
            ))}
          </dl>
        )}
        {showTiers && check?.tiers && (
          <dl className="dice-tiers" aria-label="Roll outcomes">
            <div>
              <dt>{check.defaultDifficulty - 1}−</dt>
              <dd>{check.tiers.miss}</dd>
            </div>
            <div>
              <dt>
                {check.defaultDifficulty === check.tiers.strongHitAt - 1
                  ? check.defaultDifficulty
                  : `${check.defaultDifficulty}–${check.tiers.strongHitAt - 1}`}
              </dt>
              <dd>{check.tiers.weakHit}</dd>
            </div>
            <div>
              <dt>{check.tiers.strongHitAt}+</dt>
              <dd>{check.tiers.strongHit}</dd>
            </div>
          </dl>
        )}
        {matching ? (
          <>
            <div className="dice-turn-buttons" role="group" aria-label="Turn">
              {(["action", "reaction"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={currentTurn === choice}
                  disabled={Boolean(chase || timeOutRoll)}
                  onClick={() => setTurn(choice)}
                >
                  {choice === "action" ? "Action Roll" : "Reaction Roll"}
                </button>
              ))}
            </div>
            {heroSource && chaseOption && (
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={Boolean(chase)}
                  onChange={(event) => {
                    setPickChase(event.target.checked);
                    if (event.target.checked) {
                      setTreatmentId("");
                      setHeroHealingId("");
                      setRepairId("");
                    }
                  }}
                />
                Roll for the chase ({chaseOption.name} ·{" "}
                {chaseOption.special?.label ??
                  `${chaseOption.turn === "action" ? "Action" : "Reaction"} Turn ${chaseOption.actionTurn}`}
                )
              </label>
            )}
            {heroSource && !readOnly && treatmentOptions && (
              <label>
                Treat Supporting Character
                <select
                  value={treatment ? treatmentId : ""}
                  onChange={(event) => {
                    setTreatmentId(event.target.value);
                    if (event.target.value) {
                      setPickChase(false);
                      setHeroHealingId("");
                      setRepairId("");
                    }
                  }}
                >
                  <option value="">No treatment</option>
                  {treatmentOptions.targets.map(({ id, name, grit }) => (
                    <option key={id} value={id}>
                      {name} · {grit} of 3 Grit
                    </option>
                  ))}
                </select>
              </label>
            )}
            {heroSource && !readOnly && heroHealingOptions && (
              <label>
                Heal a Hero
                <select
                  value={heroHealing ? heroHealingId : ""}
                  onChange={(event) => {
                    setHeroHealingId(event.target.value);
                    if (event.target.value) {
                      setPickChase(false);
                      setTreatmentId("");
                      setRepairId("");
                    }
                  }}
                >
                  <option value="">No Hero healing</option>
                  {heroHealingOptions.targets.map(({ id, condition, label, name }) => (
                    <option key={`${id}:${condition}`} value={`${id}:${condition}`}>
                      {name} · {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {heroSource && !readOnly && repairOptions && (
              <label>
                Time-Out repair
                <select
                  value={repair ? repairId : ""}
                  onChange={(event) => {
                    setRepairId(event.target.value);
                    if (event.target.value) {
                      setPickChase(false);
                      setTreatmentId("");
                      setHeroHealingId("");
                    }
                  }}
                >
                  <option value="">No repair</option>
                  {repairOptions.targets.map((item) => (
                    <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>
                      {item.name} ·{" "}
                      {item.kind === "object" ? coreDifficultyLabel(item.difficulty) : `${item.armorLost} Armor lost`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {combatRollsEnabled &&
              !chase &&
              !timeOutRoll &&
              heroSource &&
              turn === "reaction" &&
              (reactionTargets.length > 0 || missingAttackTarget) && (
                <label>
                  React to enemy
                  <select
                    value={reactionTargetId ?? ""}
                    onChange={(event) => {
                      setReactionTargetId(Number(event.target.value) || undefined);
                      setMeleeAllies([]);
                      setNearbyAllies([]);
                    }}
                  >
                    <option value="">No encounter target</option>
                    {missingAttackTarget && initialTarget && (
                      <option value={initialTarget.id} disabled>
                        {initialTarget.name}
                      </option>
                    )}
                    {reactionTargets.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            {encounterTarget && turn === "action" && (
              <p className="system-dice-note">Attacking {encounterTarget.name}</p>
            )}
            {missingAttackTarget && (
              <p className="system-dice-note">
                {targetsLoaded ? "This enemy is unavailable for this roll." : "Checking encounter target…"}
              </p>
            )}
            {heroSource &&
              combatCover &&
              !linkedReaction &&
              (combatCover.quickAvailable || combatCover.fullAvailable) && (
                <CoreCoverChooser
                  key={`${heroSource.id}:${combatCover.actionTurn}`}
                  cover={combatCover}
                  heroId={heroSource.id}
                  busy={rolling}
                  onMove={(move) => void moveToCover(move)}
                />
              )}
            {combatCover?.fullSpent && !linkedReaction && (
              <p className="system-dice-note">This Hero spent the Action Turn moving into Total Cover.</p>
            )}
            {automaticCover && <p className="system-dice-note">Total Cover passes this Reaction Roll automatically.</p>}
            {repair ? (
              <p className="system-dice-note">
                {repairTarget?.kind === "object"
                  ? `${coreDifficultyLabel(repairTarget.difficulty)} Focus + Fix · One Time-Out action`
                  : "Focus + Fix restores 1 Armor on Critical, 2 on Extreme, or all lost Armor on Impossible."}
              </p>
            ) : healingTarget ? (
              <p className="system-dice-note">
                {coreDifficultyLabel(healingTarget.difficulty)}{" "}
                {healingTarget.attribute === "focus" ? "Focus" : "Smooth"} + Heal
                {healingTarget.modifier ? " · −1 for treating your own Hurt" : ""} · One Time-Out action
              </p>
            ) : treatment ? (
              <p className="system-dice-note">Treatment uses Critical Focus + Heal and costs one Time-Out action.</p>
            ) : chase ? (
              <p className="system-dice-note">
                {chase.special
                  ? `${chase.special.label} requires a Critical Dangerous Reaction Roll.`
                  : chase.turn === "reaction"
                    ? "The Director sets this Dangerous Reaction Roll’s difficulty."
                    : "Keeping this Action Roll changes chase Speed."}
                {chase.gamble && " Driving at high speed makes this roll a Gamble."}
              </p>
            ) : linkedReaction ? (
              <p className="system-dice-note">
                {enemyAttackDifficulty
                  ? `Attack difficulty: ${coreDifficultyLabel(enemyAttackDifficulty)}.`
                  : "Enemy Attack sets the difficulty."}{" "}
                This roll is Dangerous.
              </p>
            ) : (
              difficultyField
            )}
            {!supporting && (
              <div className="dice-risk-options">
                {showDangerous && (
                  <div className="dice-rule-option">
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={dangerous}
                        onChange={(event) => setDangerous(event.target.checked)}
                      />
                      Dangerous Roll
                    </label>
                    {ruleButton("dangerous")}
                  </div>
                )}
                <div className="dice-rule-option">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={gamble || recklessGamble}
                      disabled={recklessGamble}
                      onChange={(event) => setGamble(event.target.checked)}
                    />
                    Gamble
                  </label>
                  {ruleButton("gamble")}
                </div>
              </div>
            )}
            {supporting ? (
              <label>
                Attribute
                <select
                  value={supportingAttribute}
                  onChange={(event) => setSupportingAttribute(event.target.value as CoreSupportAttribute)}
                >
                  {[...CORE_SUPPORT_ATTRIBUTES].sort().map((key) => (
                    <option key={key} value={key}>
                      {key[0].toUpperCase() + key.slice(1)} ({supporting.attributes[key]})
                    </option>
                  ))}
                </select>
              </label>
            ) : heroSource || manualGmRoll ? (
              <>
                <div className="dice-field-row">
                  <label>
                    Attribute
                    <select
                      value={heroSource ? rollAttribute : ""}
                      disabled={!heroSource || Boolean(chase?.special || timeOutRoll)}
                      onChange={(event) => setAttribute(event.target.value)}
                    >
                      {manualGmRoll && <option value="" />}
                      {heroSource?.attributes.map((stat) => (
                        <option key={stat.key} value={stat.key}>
                          {stat.label} ({stat.score})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Skill
                    <select
                      value={heroSource ? rollSkill : ""}
                      disabled={!heroSource || Boolean(chase?.special || timeOutRoll)}
                      onChange={(event) => setSkill(event.target.value)}
                    >
                      {manualGmRoll && <option value="" />}
                      {heroSource?.skills.map((stat) => (
                        <option key={stat.key} value={stat.key}>
                          {stat.label} ({stat.score})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {!!weapons?.length && (
                  <label>
                    Weapon for Shoot
                    <select
                      value={weapon?.index ?? ""}
                      onChange={(event) => {
                        setWeaponIndex(event.target.value === "" ? undefined : Number(event.target.value));
                        setShootRange(undefined);
                        setFullAuto(false);
                        setSecondWeaponIndex(undefined);
                      }}
                    >
                      <option value="">Choose a weapon</option>
                      {weapons.map(({ index, label, ammo, jam }) => (
                        <option key={index} value={index}>
                          Gear {index + 1} · {label} ·{" "}
                          {"shots" in ammo ? `${ammo.shots} munitions` : ammo.loaded ? "Loaded" : "Empty"}
                          {jam ? " · Jam check" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {dryWeapon && <p className="system-dice-note">Update the weapon’s ammunition on the Hero sheet.</p>}
                {weapon?.accurate && savedAim?.available && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={rolling}
                    onClick={() => void roll(undefined, true)}
                  >
                    Take aim (Accurate)
                  </button>
                )}
                {aimWaiting && (
                  <p className="system-dice-note">Aiming at {savedAim?.target?.name}. Wait for the next Action Turn.</p>
                )}
                {savedAim?.ready && savedAim.target && turn === "action" && (
                  <p className="system-dice-note">Aim ready against {savedAim.target.name}.</p>
                )}
                {weapon && (
                  <label>
                    Target range
                    <select
                      value={shootRange ?? ""}
                      onChange={(event) => {
                        setShootRange(
                          [...CORE_COMBAT_RANGES, ...CORE_CAREFREE_WEAPONS].find(
                            (range) => range === event.target.value
                          )
                        );
                        setFullAuto(false);
                        setSecondWeaponIndex(undefined);
                      }}
                    >
                      <option value="">Set modifiers manually</option>
                      {CORE_COMBAT_RANGES.map((range) => (
                        <option key={range} value={range} disabled={weapon.ranges[range] === false}>
                          {CORE_COMBAT_RANGE_LABELS[range]}
                          {weapon.ranges[range] === false ? " · Unavailable" : ""}
                        </option>
                      ))}
                      <option value="one-handed" disabled={weapon.bulky}>
                        Carefree Bullets · One-handed
                      </option>
                      <option value="two-handed">Carefree Bullets · Two-handed</option>
                    </select>
                  </label>
                )}
                {shotAdjustment && shotAdjustment.gamble && <p className="system-dice-note">This shot is a Gamble.</p>}
                {mayUseFullAuto && !dryWeapon && !coverWeapon && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedRange)}
                      onChange={(event) => setFullAuto(event.target.checked)}
                    />
                    Full Auto (+1 die, one mag)
                  </label>
                )}
                {!!secondWeapons?.length && (
                  <label>
                    Second weapon for Full Auto
                    <select
                      value={secondWeapon?.index ?? ""}
                      onChange={(event) =>
                        setSecondWeaponIndex(event.target.value === "" ? undefined : Number(event.target.value))
                      }
                    >
                      <option value="">Use one weapon</option>
                      {secondWeapons.map(({ index, label }) => (
                        <option key={index} value={index}>
                          Gear {index + 1} · {label} · 1 mag for +1 die
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {shootingAllies.length > 0 && (
                  <fieldset>
                    <legend>Shooting Gamble</legend>
                    <label>
                      Allies in Melee with the target
                      <select
                        multiple
                        value={shootingRisk.melee.map(String)}
                        onChange={(event) =>
                          setMeleeAllies(Array.from(event.target.selectedOptions, ({ value }) => Number(value)))
                        }
                      >
                        {shootingAllies.map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {explosiveShot && (
                      <label>
                        Allies near the blast
                        <select
                          multiple
                          value={shootingRisk.nearby.map(String)}
                          onChange={(event) =>
                            setNearbyAllies(Array.from(event.target.selectedOptions, ({ value }) => Number(value)))
                          }
                        >
                          {shootingAllies.map(({ id, name }) => (
                            <option key={id} value={id}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </fieldset>
                )}
                {!!coveringWeapons?.length && !selectedRange && (
                  <label>
                    Covering Fire weapon
                    <select
                      value={coverWeapon?.index ?? ""}
                      onChange={(event) => {
                        setCoverWeaponIndex(event.target.value === "" ? undefined : Number(event.target.value));
                        setCoverRange(undefined);
                      }}
                    >
                      <option value="">No Covering Fire</option>
                      {coveringWeapons.map(({ index, label, rapidFire }) => (
                        <option key={index} value={index}>
                          Gear {index + 1} · {label}
                          {rapidFire ? " · Rapid Fire" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {coverWeapon && (
                  <>
                    {!effectiveRange && (
                      <label>
                        Covering Fire range
                        <select
                          value={coverCarefree && selectedCoverRange ? "carefree" : (selectedCoverRange ?? "")}
                          onChange={(event) =>
                            setCoverRange(
                              event.target.value === "carefree"
                                ? "carefree"
                                : coverWeapon.fullAutoRanges.find((range) => range === event.target.value)
                            )
                          }
                        >
                          <option value="">Choose the range</option>
                          {coverWeapon.fullAutoRanges.map((range) => (
                            <option key={range} value={range}>
                              {CORE_COMBAT_RANGE_LABELS[range]}
                            </option>
                          ))}
                          {!weapon && coreMayUseFullAuto(coverWeapon, "medium", "one-handed") && (
                            <option value="carefree">Carefree Bullets · Medium</option>
                          )}
                        </select>
                      </label>
                    )}
                    <p className="system-dice-note">
                      Spend one loaded mag.
                      {coverOnly ? " Uses the Action Turn." : " Also roll a regular shot with the other weapon."}
                    </p>
                  </>
                )}
                {pendingCoverDice > 0 && (
                  <p className="system-dice-note">Covering Fire pending (+{pendingCoverDice} before enemy Feats).</p>
                )}
                {(!!gear?.length || manualGmRoll) && !coverOnly && !automaticCover && (
                  <label>
                    Sacrifice gear for +1 die
                    <select
                      value={sacrifice?.index ?? ""}
                      disabled={manualGmRoll}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSacrificedGear(
                          value === "" ? undefined : gear?.find(({ index }) => index === Number(value))
                        );
                      }}
                    >
                      <option value="">{manualGmRoll ? "" : "Keep all gear"}</option>
                      {gear?.map(({ index, label }) => (
                        <option key={index} value={index}>
                          Gear {index + 1} · {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {availableAdrenaline > 0 && !coverOnly && !automaticCover && (
                  <div
                    className="dice-adrenaline"
                    role="group"
                    aria-labelledby="dice-adrenaline-label"
                    aria-describedby="dice-adrenaline-hint"
                  >
                    <span id="dice-adrenaline-label">Adrenaline</span>
                    <div className="dice-adrenaline-bolts">
                      {Array.from({ length: availableAdrenaline }, (_, index) => index + 1).map((points) => (
                        <button
                          key={points}
                          type="button"
                          className={points <= bonusDice ? "filled" : undefined}
                          aria-label={`Spend ${points} Adrenaline for +${points} ${points === 1 ? "die" : "dice"}`}
                          aria-pressed={bonusDice === points}
                          disabled={points > maxAdrenalineDice}
                          onClick={() => setAdrenalineDice(bonusDice === points ? 0 : points)}
                        >
                          <Zap aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                    <small id="dice-adrenaline-hint">+1 per adrenaline spent</small>
                  </div>
                )}
                {manualGmRoll && (
                  <label>
                    Adrenaline
                    <input type="number" value="" disabled />
                  </label>
                )}
                {canClearDistracted && (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={clearDistracted}
                      onChange={(event) => setClearDistracted(event.target.checked)}
                    />
                    Spend 2 Adrenaline to clear Distracted
                  </label>
                )}
                <div className="dice-modifier-row">
                  <div className="dice-rule-option">
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={recklessGamble}
                        disabled={manualGmRoll}
                        onChange={(event) => setReckless(event.target.checked)}
                      />
                      Act recklessly (+1, Gamble)
                    </label>
                    {ruleButton("reckless")}
                  </div>
                  <label className="dice-modifier-control">
                    Mods <span aria-hidden="true">±</span>
                    <input
                      type="number"
                      min={-20}
                      max={20}
                      value={manualGmRoll ? "" : poolModifier}
                      disabled={manualGmRoll}
                      onChange={(event) => setPoolModifier(Number(event.target.value))}
                    />
                  </label>
                </div>
              </>
            ) : null}
            {!supporting && !heroSource && (
              <label>
                Dice after modifiers
                <input
                  type="number"
                  min={2}
                  max={9}
                  value={poolCount}
                  onChange={(event) => setPoolCount(Number(event.target.value))}
                />
              </label>
            )}
          </>
        ) : mode === "save" && diceRules.save ? (
          <>
            <div className="dice-field-row">
              <label>
                Save
                <select
                  value={saveLabel}
                  disabled={Boolean(initialSave?.source)}
                  onChange={(event) => setSaveLabel(event.target.value)}
                >
                  {diceRules.save.types.map((type) => (
                    <option value={type.label} key={type.id}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Target
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={target}
                  readOnly={Boolean(initialSave?.source)}
                  onChange={(event) => setTarget(Number(event.target.value))}
                />
              </label>
            </div>
            {initialSave?.activeCondition && diceRules.save.poolLabels && (
              <p className="system-dice-note">
                {initialSave.activeCondition} adds 1 to {diceRules.save.poolLabels.unfavorable}. Enter other modifiers
                below.
              </p>
            )}
            {firstUses.length > 0 && (
              <label>
                Reason for check
                <select value={firstUse} onChange={(e) => setFirstUse(e.target.value)}>
                  <option value="">Ordinary check</option>
                  {firstUses.map((use) => (
                    <option key={use}>{use}</option>
                  ))}
                </select>
              </label>
            )}
            {diceRules.save.opposedBest && (
              <>
                <label>
                  Check type
                  <select
                    value={opposedMode}
                    onChange={(event) => setOpposedMode(event.target.value as typeof opposedMode)}
                  >
                    <option value="">Standard</option>
                    <option value="active">Opposed (acting first)</option>
                    <option value="open">Open opposed</option>
                  </select>
                </label>
                {opposedMode && (
                  <div className="dice-field-row">
                    <label>
                      Opposing roll
                      <select
                        value={opposingKey}
                        onChange={(e) => {
                          setOpposingKey(e.target.value);
                          setSecondUse("");
                        }}
                      >
                        <option value="">Enter a rating</option>
                        {opposingKey && !opposingSheetCheck && (
                          <option disabled value={opposingKey}>
                            Rating unavailable
                          </option>
                        )}
                        {opposingSheets
                          .filter((pc) => pc.checks.length)
                          .map((pc) => (
                            <optgroup key={pc.checks[0].key} label={pc.name}>
                              {pc.checks.map((check) => (
                                <option key={check.key} value={check.key}>
                                  {check.setup.label} {check.setup.target}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                      </select>
                    </label>
                    {!opposingKey && (
                      <>
                        <label>
                          Opposing check
                          <input
                            maxLength={40}
                            value={opposingLabel}
                            onChange={(event) => setOpposingLabel(event.target.value)}
                          />
                        </label>
                        <label>
                          Opposing target
                          <input
                            type="number"
                            min={1}
                            max={20}
                            value={opposingTarget}
                            onChange={(event) => setOpposingTarget(Number(event.target.value))}
                          />
                        </label>
                      </>
                    )}
                    {opposingSheetCheck?.activeCondition && (
                      <p>
                        {opposingSheetCheck.activeCondition} adds one {diceRules.save.poolLabels?.unfavorable} die.
                      </p>
                    )}
                    {secondUses.length > 0 && (
                      <label>
                        Reason for opposing check
                        <select value={secondUse} onChange={(e) => setSecondUse(e.target.value)}>
                          <option value="">Ordinary check</option>
                          {secondUses.map((use) => (
                            <option key={use}>{use}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      Opposing extra dice (+ favorable, − unfavorable)
                      <input
                        type="number"
                        min={-19}
                        max={19}
                        value={opposingNetDice}
                        onChange={(event) => setOpposingNetDice(Number(event.target.value))}
                      />
                    </label>
                  </div>
                )}
              </>
            )}
            {diceRules.save.poolLabels && (
              <div className="dice-field-row">
                <label>
                  {diceRules.save.poolLabels.favorable}
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={favorable}
                    onChange={(event) => setFavorable(Number(event.target.value))}
                  />
                </label>
                <label>
                  {diceRules.save.poolLabels.unfavorable}
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={unfavorable}
                    onChange={(event) => setUnfavorable(Number(event.target.value))}
                  />
                </label>
              </div>
            )}
            {(diceRules.save.outcomes.advantage || diceRules.save.outcomes.disadvantage) && (
              <>
                <div className="dice-position-row" aria-label="Save position">
                  {(["normal", "advantage", "disadvantage"] as const).map((position) => (
                    <button
                      key={position}
                      className={savePosition === position ? "selected" : ""}
                      onClick={() => setSavePosition(position)}
                    >
                      {position === "normal" ? "Normal" : position === "advantage" ? "ADV" : "DIS"}
                    </button>
                  ))}
                </div>
                <p className="system-dice-note">
                  ADV/DIS changes the outcome quality. It does not add dice or change the d20 result.
                </p>
              </>
            )}
            <p className="system-dice-note">
              Roll d20 {diceRules.save.success === "equal-or-under" ? "equal to or under" : "equal to or over"} the
              target. Natural {diceRules.save.automaticSuccess} succeeds; natural {diceRules.save.automaticFailure}{" "}
              fails.
            </p>
          </>
        ) : mode === "skill" && !fixed ? (
          <>
            <div className="dice-field-row">
              <label>
                Modifier
                <input
                  type="number"
                  min={-20}
                  max={20}
                  value={modifier}
                  onChange={(event) => setModifier(Number(event.target.value))}
                />
              </label>
              <label>
                Difficulty
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={difficulty}
                  onChange={(event) => setDifficulty(Number(event.target.value))}
                />
              </label>
            </div>
            <p className="system-dice-note">
              Roll {check?.dice ?? "2d6"} plus skill and attribute modifiers against the difficulty.
            </p>
          </>
        ) : (
          <>
            {mode === "damage" && (
              <div className="dice-position-row" aria-label="Attack position">
                {(["normal", "impaired", "enhanced"] as const).map((position) => (
                  <button
                    key={position}
                    className={damagePosition === position ? "selected" : ""}
                    onClick={() => setDamagePosition(position)}
                  >
                    {position}
                  </button>
                ))}
              </div>
            )}
            {mode === "dice" && allDice && customDice.length > 0 && (
              <label className="dice-custom-select">
                System die
                <select value={customId} onChange={(e) => setCustomId(e.target.value)}>
                  <option value="">Standard dice</option>
                  {customDice.map((die) => (
                    <option key={die.id} value={die.id}>
                      {die.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!selectedCustom && (mode === "dice" || (mode === "damage" && damagePosition === "normal")) && (
              <div className="die-row">
                {(mode === "dice" ? visibleSides : [...SUPPORTED_DIE_SIDES].reverse()).map((die) => (
                  <button key={die} className={sides === die ? "selected" : ""} onClick={() => setSides(die)}>
                    d{die}
                  </button>
                ))}
              </div>
            )}
            {mode !== "skill" && (
              <DiceCountRow count={count} sides={rollSides} custom={selectedCustom} onChange={setCount} />
            )}
            {!selectedCustom && (
              <div className="dice-count-row">
                <output className="dice-modifier-value">
                  MODIFIER: <strong>{rollModifier > 0 ? `+${rollModifier}` : rollModifier}</strong>
                </output>
                <DiceStepButtons
                  value={rollModifier}
                  min={limits?.min ?? -100}
                  max={limits?.max ?? 100}
                  onChange={setModifier}
                  increaseLabel="Increase modifier"
                  decreaseLabel="Decrease modifier"
                />
              </div>
            )}
            {mode === "damage" && damagePosition !== "normal" && (
              <p className="system-dice-note">
                {damagePosition === "impaired" ? "Impaired damage uses d4." : "Enhanced damage uses d12."}
              </p>
            )}
            {mode === "damage" && (
              <p className="system-dice-note">
                Multiple attackers, bonus damage, and dual weapons keep the single highest die.
              </p>
            )}
          </>
        )}

        {error && <p className="form-error">{error}</p>}
        {planB}
        <div className="dice-roll-footer">
          <button
            className="primary-button"
            onClick={() => void roll()}
            disabled={
              rolling ||
              (mode === "dice" && !selectedCustom && !sides) ||
              (matching &&
                (needsDifficulty ||
                  missingAttackTarget ||
                  invalidPool ||
                  aimWaiting ||
                  (!linkedReaction && combatCover?.fullSpent) ||
                  dryWeapon ||
                  shotAdjustment === false ||
                  Boolean(coverWeapon && !selectedCoverRange) ||
                  Boolean(
                    sacrifice &&
                    !coverOnly &&
                    (sacrifice.index === weapon?.index ||
                      sacrifice.index === secondWeapon?.index ||
                      sacrifice.index === coverWeapon?.index)
                  )))
            }
          >
            <Dices />{" "}
            {rolling
              ? "Rolling…"
              : needsDifficulty
                ? "Choose a difficulty to roll"
                : matching && automaticCover
                  ? "Keep automatic success"
                  : matching && coverOnly
                    ? "Lay Covering Fire"
                    : matching && pendingCoverDice > 0
                      ? "Roll Reaction"
                      : mode === "dice" && !sides && !selectedCustom
                        ? "No dice available"
                        : `Roll ${matching ? `${matchingCount}d6` : selectedCustom ? `${count} × ${selectedCustom.name}` : expression}`}
          </button>
          {mode === "dice" && (
            <label className="dice-result-mode">
              RESULT:
              <select value={resultSelection} onChange={(event) => setSelection(event.target.value as Selection)}>
                <option value="">Add all dice</option>
                <option value="separate">Separate values</option>
                <option value="kh1">Pick highest</option>
                <option value="kl1">Pick lowest</option>
                <option value="dh1" disabled={count === 1}>
                  Drop highest
                </option>
                <option value="dl1" disabled={count === 1}>
                  Drop lowest
                </option>
              </select>
            </label>
          )}
          {!chase && !timeOutRoll && (
            <div className={`dice-visibility-row${isGm ? "" : " player"}`} role="group" aria-label="Roll visibility">
              {(!supporting || supporting.introduced) && (
                <button
                  type="button"
                  className={visibility === "public" ? "selected" : ""}
                  title={rollVisibilityNotice("public", isGm)}
                  aria-pressed={visibility === "public"}
                  onClick={() => setVisibility("public")}
                >
                  Standard
                </button>
              )}
              <button
                type="button"
                className={visibility === "private" ? "selected" : ""}
                title={rollVisibilityNotice("private", isGm)}
                aria-pressed={visibility === "private"}
                onClick={() => setVisibility("private")}
              >
                Private
              </button>
              {isGm && (
                <button
                  type="button"
                  className={visibility === "invisible" ? "selected" : ""}
                  title={rollVisibilityNotice("invisible", isGm)}
                  aria-pressed={visibility === "invisible"}
                  onClick={() => setVisibility("invisible")}
                >
                  Invisible
                </button>
              )}
            </div>
          )}
          {!chase && !timeOutRoll && visibility !== "public" && (
            <p className="system-dice-note">{rollVisibilityNotice(visibility, isGm)}</p>
          )}
        </div>
        {preferences && onPreferences && !readOnly && (
          <>
            <button
              type="button"
              className="dice-appearance-toggle"
              aria-expanded={appearanceOpen}
              onClick={() => setAppearanceOpen(!appearanceOpen)}
            >
              Your 3D dice {appearanceOpen ? "−" : "+"}
            </button>
            {appearanceOpen && (
              <DicePreferencesPanel
                key={preferences.theme}
                preferences={preferences}
                onChanged={onPreferences}
                theme={theme}
                roomEnabled={room3dEnabled}
                presentation={presentation}
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
