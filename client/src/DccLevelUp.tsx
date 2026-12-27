import { spellSettings } from "@devils-toys/shared";
import { DccMercurialTable } from "./DccMercurialTable";
import { DccWizardSpellPicker } from "./DccWizardSpellPicker";
import { DccCitedNote } from "./DccPageBook";
import { DccRuleBook } from "./DccRuleBook";
import { ArrowUp } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useWizardField } from "./WizardExit";
import {
  dccCurrentLevel,
  dccSheetModifier,
  dccNewDivineSlots,
  spellKey,
  usesDccArcanePicker,
  dccInteger,
  occupationAncestry,
  type DccAlignment,
  type DccAncestry,
  type DccClass,
  type DccAdvancement,
  type DccLevelChoices,
  type DccWizardSelection,
  type DccLevelPreview
} from "@devils-toys/shared";
import { DccClericSpellList } from "./DccClericSpellList";
import { DccClericReview } from "./DccClericReview";
import { DccDeityPicker } from "./DccDeityPicker";
import { DieIcon } from "./DiceCountRow";
import { DccClassPortrait } from "./DccClassPortrait";
import { Modal } from "./Modal";
import { api } from "./api";
import "./DccLevelUp.css";

type Sheet = Record<string, unknown>;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function LuckyWeaponHelp({ text, modifier }: { text: string; modifier?: number }) {
  // Installed packages predating the placeholder use the original level-1 wording.
  const template = text.includes("{modifier}") ? text : text.replace("at level 1", "at level 1 {modifier}");
  const [before, after] = template.split("{modifier}");
  const signed = modifier === undefined ? "—" : modifier >= 0 ? "+" + modifier : String(modifier);
  return (
    <small>
      {before}
      {after === undefined && " "}
      <strong className="dcc-luck-modifier">({signed})</strong>
      {after}
    </small>
  );
}

export function DccXpTarget({ sheet, thresholds }: { sheet: Sheet; thresholds: number[] }) {
  const level = dccCurrentLevel(sheet);
  if (level === undefined) return null;
  if (level >= thresholds.length) return <small>Level {thresholds.length} · End of core progression</small>;
  return <span>/{thresholds[level]}</span>;
}

export function DccLevelButton({
  sheet,
  rules,
  gm,
  editable,
  busy,
  onOpen
}: {
  sheet: Sheet;
  rules: Pick<DccAdvancement, "xp"> & { creation: Pick<DccAdvancement["creation"], "survivorPromotion"> };
  gm: boolean;
  editable: boolean;
  busy: boolean;
  onOpen: () => void;
}) {
  const level = dccCurrentLevel(sheet);
  const xp = dccInteger(sheet.xp) ?? 0;
  if (!editable || (level !== undefined && level >= rules.xp.length)) return null;
  const target = level === undefined ? undefined : rules.xp[level];
  const survivor = rules.creation.survivorPromotion && gm && level === 0 && xp < rules.xp[0];
  return (
    <button
      className="secondary-button"
      type="button"
      disabled={busy || (!survivor && target !== undefined && xp < target)}
      onClick={onOpen}
    >
      <ArrowUp size={16} aria-hidden="true" />
      {survivor ? "Promote funnel survivor" : "Level up"}
    </button>
  );
}

function display(value: unknown): string {
  if (Array.isArray(value))
    return value
      .map((v) => (v && typeof v === "object" ? [v.title, v.text].filter(Boolean).join(" · ") : String(v ?? "")))
      .join("\n");
  return value == null || value === "" ? "—" : String(value);
}

export function DccLevelUp({
  draftKey,
  sheet,
  rules,
  roomId,
  endpoint,
  gm,
  enabledClasses,
  weaponTypes,
  rulesMarkdown,
  onApplied,
  onClose
}: {
  sheet: Sheet;
  rules: DccAdvancement;
  roomId?: number;
  endpoint: string;
  gm: boolean;
  enabledClasses?: string[];
  weaponTypes: string[];
  rulesMarkdown: string;
  onApplied: () => Promise<void>;
  draftKey?: string;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState("");
  const level = dccCurrentLevel(sheet) ?? (current ? Number(current) : undefined);
  const promotion = level === 0;
  const knownRace = occupationAncestry(rules, sheet.occupation);
  const [ancestry, setAncestry] = useWizardField<DccAncestry | "">(draftKey, "ancestry", knownRace ?? "");
  const [chosen, setChosen] = useWizardField<DccClass | "">(draftKey, "class", "");
  const classOptions = Object.keys(rules.classes).filter(
    (key) => rules.classes[key].promotion.ancestry === ancestry && (!enabledClasses || enabledClasses.includes(key))
  );
  const cls = promotion
    ? classOptions.length === 1
      ? classOptions[0]
      : classOptions.includes(chosen)
        ? chosen
        : undefined
    : (sheet.class as DccClass);
  const definition = cls && Object.hasOwn(rules.classes, cls) ? rules.classes[cls as DccClass] : undefined;
  const alignments = Object.keys(rules.creation.alignmentDescriptions);
  const knownAlignment = alignments.find((a) => a.toLowerCase() === String(sheet.alignment).trim().toLowerCase());
  const [alignment, setAlignment] = useWizardField<DccAlignment | "">(draftKey, "alignment", knownAlignment ?? "");
  const titleCount = definition && alignment ? definition.titles[alignment].length : undefined;
  const [deity, setDeity] = useWizardField(draftKey, "deity", String(sheet.deity ?? ""));
  const [step, setStep] = useWizardField<"class" | "deity" | "spells">(draftKey, "step", "class");
  const choosingFaith = promotion && Boolean(definition?.rows[0].divineSpells);
  const deities = rules.deities[alignment]?.names ?? [];
  const [weapon, setWeapon] = useWizardField(
    draftKey,
    "weapon",
    weaponTypes.find(
      (name) =>
        name.toLowerCase() ===
        String(sheet.luckyWeapon ?? "")
          .trim()
          .toLowerCase()
    ) ?? ""
  );
  const [luckySpell, setLuckySpell] = useWizardField(draftKey, "luckySpell", "");
  const [spellOptions, setSpellOptions] = useState<string[]>([]);
  const [grantMode, setGrantMode] = useWizardField(draftKey, "grantMode", "random");
  const [grants, setGrants] = useWizardField<Record<number, string[]>>(draftKey, "grants", {});
  const [randomGrants, setRandomGrants] = useWizardField<string[][]>(draftKey, "randomGrants", []);
  const [editedRolls, setEditedRolls] = useWizardField<Record<number, string[]>>(draftKey, "editedRolls", {});
  const [customGrants, setCustomGrants] = useWizardField<Record<number, string>>(draftKey, "customGrants", {});
  const selectedAt = (i: number) => {
    if (grantMode === "custom")
      return (customGrants[i] ?? "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    if (grantMode === "choose") return grants[i] ?? [];
    return (grantMode === "editRandom" && editedRolls[i]) || randomGrants[i] || [];
  };
  const knownSpells = Array.isArray(sheet.spells)
    ? sheet.spells.map((spell) => spellKey(String(typeof spell === "string" ? spell : (spell?.title ?? ""))))
    : [];
  const castingAbility = definition?.promotion.castingAbility;
  const canCast = castingAbility && rules.magic[(dccInteger(sheet[castingAbility]) ?? 0) - 3]?.maximum;
  const slots = definition && level !== undefined ? dccNewDivineSlots(definition.rows, level, canCast || 0) : [];
  if (promotion && slots.length) slots[0] = Math.max(0, slots[0] - knownSpells.length);
  const spellLevels = slots.map((count, i) => ({ count, i })).filter(({ count }) => count > 0);
  const laterGrants = !promotion && spellLevels.length > 0;
  const incompleteGrants = spellLevels.some(({ count, i }) =>
    promotion ? !selectedAt(i).length : selectedAt(i).length !== count
  );
  const dccReverseForms = spellSettings(rules.play).reverseForms ?? {};
  const dccPatronGrants = spellSettings(rules.play).patrons ?? [];
  const wizardStep = usesDccArcanePicker(cls, rules) && Boolean(canCast);
  const [wizard, setWizard] = useWizardField<DccWizardSelection | undefined>(draftKey, "wizard", undefined);
  const [wizardPicks, setWizardPicks] = useWizardField<string[] | undefined>(draftKey, "wizardPicks", undefined);
  const [learnedForms, setLearnedForms] = useWizardField<Record<string, string>>(draftKey, "forms", {});
  const learning = promotion
    ? (wizardPicks ?? wizard?.starting ?? []).map((name) => ({ name, rank: 1 }))
    : (wizard?.checks ?? []).filter((c) => c.die + c.modifier >= (spellSettings(rules.play).studyBase ?? 10) + c.rank);
  const patronSlot = (name: string, rank: number) =>
    name === rules.creation.dependentSpell || name === rules.creation.dependentSpell + " (level " + rank + ")";
  const missingGrant =
    wizardStep && learning.some(({ name, rank }) => patronSlot(name, rank) && !learnedForms[name]?.trim());
  const missingForm = wizardStep && learning.some(({ name }) => dccReverseForms[name] && !learnedForms[name]);
  const invalidStarting =
    promotion &&
    wizardStep &&
    wizard &&
    wizardPicks &&
    (wizardPicks.length !== wizard.starting.length ||
      (wizardPicks.includes(rules.creation.dependentSpell) &&
        !definition?.promotion.freePatronPair &&
        ![...wizardPicks, ...knownSpells].some((n) => spellKey(n) === spellKey(rules.creation.pairedSpells[0]))));
  const luckyOptions =
    wizardStep && wizard
      ? [
          ...new Set([
            ...spellOptions.filter((name) => !wizard.starting.includes(name)),
            ...(wizardPicks ?? wizard.starting)
          ])
        ]
      : spellOptions;
  const selectedLuckySpell = luckyOptions.includes(luckySpell) ? luckySpell : "";
  const [hpRolls, setHpRolls] = useWizardField<Record<string, number>>(draftKey, "hpRolls", {});
  const hpKey = level + ":" + definition?.hitDie;
  const hp = hpRolls[hpKey];
  useEffect(() => {
    let active = true;
    api<{ level: number; sides: number; result: number }[]>(endpoint + "/hp-roll")
      .then((records) => {
        if (!active) return;
        if (!Array.isArray(records))
          throw new Error("The server could not load saved HP rolls. Check that the client and server builds match.");
        const saved = Object.fromEntries(records.map((r) => [r.level + ":" + r.sides, r.result]));
        setHpRolls((old) => ({ ...saved, ...old }));
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);
  const [customTitle, setCustomTitle] = useWizardField(draftKey, "title", String(sheet.title ?? ""));
  const [seed] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")
  );
  const [mercurialPreview, setMercurialPreview] = useState<DccLevelPreview>();
  const [preview, setPreview] = useState<DccLevelPreview>();
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const [splitAt, setSplitAt] = useState(0);
  useLayoutEffect(() => {
    const form = formRef.current;
    const modal = form?.closest<HTMLElement>(".modal");
    if (!preview || !form || !modal) {
      setSplitAt(0);
      return;
    }
    function measure() {
      // Measure both table halves at the normal modal width before deciding to widen it.
      form!.removeAttribute("data-split-review");
      const rows = Array.from(form!.querySelectorAll<HTMLTableRowElement>("tbody tr"));
      let split = 0;
      if (
        window.matchMedia("(min-width: 900px)").matches &&
        rows.length > 1 &&
        modal!.scrollHeight > modal!.clientHeight + 1
      ) {
        const heights = rows.map((row) => row.offsetHeight);
        const half = heights.reduce((sum, height) => sum + height, 0) / 2;
        let cumulative = 0;
        let closest = Infinity;
        for (let i = 0; i < heights.length - 1; i++) {
          cumulative += heights[i];
          const distance = Math.abs(cumulative - half);
          if (distance < closest) {
            closest = distance;
            split = i + 1;
          }
        }
        form!.setAttribute("data-split-review", "");
      }
      setSplitAt(split);
    }
    measure();
    window.addEventListener("resize", measure);
    document.fonts.addEventListener("loadingdone", measure);
    form.addEventListener("toggle", measure, true);
    return () => {
      form.removeAttribute("data-split-review");
      window.removeEventListener("resize", measure);
      document.fonts.removeEventListener("loadingdone", measure);
      form.removeEventListener("toggle", measure, true);
    };
  }, [preview]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const survivor = rules.creation.survivorPromotion && gm && promotion && (dccInteger(sheet.xp) ?? 0) < rules.xp[0];
  const threshold = level == null ? undefined : rules.xp[level];
  const eligible = threshold !== undefined && ((dccInteger(sheet.xp) ?? 0) >= threshold || survivor);
  const available = (c: string) => !enabledClasses || enabledClasses.includes(c);
  const divineWeapons = definition?.rows[0].divineSpells && rules.deities[alignment]?.weapons;
  const choices = (): DccLevelChoices => ({
    class: cls as DccClass,
    alignment: alignment as DccAlignment,
    ancestry: ancestry || undefined,
    currentLevel: current ? Number(current) : undefined,
    survivor,
    hpRoll: hp,
    title: level !== undefined && titleCount !== undefined && level >= titleCount ? customTitle : undefined,
    seed,
    luckyWeapon: promotion && definition?.promotion.luckyWeapon ? weapon : undefined,
    deity: promotion && definition?.rows[0].divineSpells ? deity : undefined,
    luckySpell:
      promotion && definition?.promotion.luckySpell && (!wizardStep || step === "spells")
        ? learnedForms[selectedLuckySpell]?.trim() || selectedLuckySpell
        : undefined,
    learnedForms: wizardStep && step === "spells" ? learnedForms : undefined,
    wizardStarting: wizardStep && promotion && step === "spells" ? wizardPicks : undefined,
    divineGrants: choosingFaith && spellLevels.length ? selectedAt(0) : undefined,
    divineGrantsByLevel:
      laterGrants && step === "spells" ? slots.map((count, i) => (count ? selectedAt(i) : [])) : undefined
  });
  async function rollHitDie() {
    const result = await api<{ hpRoll: number }>(endpoint + "/hp-roll", {
      method: "POST",
      body: JSON.stringify({ class: cls, currentLevel: level })
    });
    setHpRolls((old) => ({ ...old, [hpKey]: result.hpRoll }));
  }

  async function rollHp() {
    if (busy || hp !== undefined || level === undefined || !definition) return;
    setBusy(true);
    setError("");
    try {
      await rollHitDie();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function attemptStudy(name: string, rank: number) {
    if (busy || !wizardStep) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<DccWizardSelection>(endpoint, {
        method: "POST",
        body: JSON.stringify({ choices: choices(), studySpell: { name, rank } })
      });
      setWizard(result);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (busy || hp === undefined || (step === "spells" && missingForm)) return;
    if (!preview && choosingFaith && step === "class") {
      setStep("deity");
      setError("");
      return;
    }
    if (mercurialPreview) {
      setPreview(mercurialPreview);
      setMercurialPreview(undefined);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const selection = choices();
      if (!preview && wizardStep && step === "class") {
        const rolled = await api<DccLevelPreview>(endpoint, {
          method: "POST",
          body: JSON.stringify({ choices: selection })
        });
        if (!rolled.wizard) throw new Error("The server did not return spell choices.");
        if (JSON.stringify(wizard?.starting) !== JSON.stringify(rolled.wizard.starting)) setWizardPicks(undefined);
        setSpellOptions(rolled.spells);
        setWizard(rolled.wizard);
        setStep("spells");
        return;
      }
      if (!preview && ((choosingFaith && step === "deity") || (laterGrants && step === "class"))) {
        if (choosingFaith && !deities.includes(deity)) return;
        // Use the same seeded server preview that will be reviewed and confirmed.
        const rolled = await api<DccLevelPreview>(endpoint, {
          method: "POST",
          body: JSON.stringify({ choices: { ...selection, divineGrants: undefined } })
        });
        const nextRoll = choosingFaith
          ? [rolled.spells.filter((name) => !knownSpells.includes(spellKey(name)))]
          : (rolled.divineRolls ?? []);
        if (JSON.stringify(nextRoll) !== JSON.stringify(randomGrants)) {
          setEditedRolls({});
        }
        setRandomGrants(nextRoll);
        setStep("spells");
        return;
      }
      const body = JSON.stringify({
        choices: selection,
        confirm: preview?.fingerprint,
        rollMercurial: (!preview && wizardStep && step === "spells") || undefined
      });
      if (preview) {
        await api(endpoint, { method: "POST", body });
        await onApplied();
      } else {
        const result = await api<DccLevelPreview>(endpoint, { method: "POST", body });
        if (wizardStep && result.mercurial?.length) setMercurialPreview(result);
        else setPreview(result);
        if (!wizardStep) setSpellOptions(result.spells);
      }
    } catch (cause) {
      setError((cause as Error).message);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  const currentLuckModifier = dccSheetModifier(sheet, "luck", rules.modifiers);
  const luckySpellPicker = promotion && definition?.promotion.luckySpell && luckyOptions.length > 0 && (
    <label>
      Lucky first-level spell (optional)
      <select
        value={selectedLuckySpell}
        onChange={(event) => {
          setLuckySpell(event.target.value);
          setPreview(undefined);
        }}
      >
        <option value="">None</option>
        {luckyOptions.map((name) => (
          <option key={name} value={name}>
            {learnedForms[name]?.trim() || name}
          </option>
        ))}
      </select>
      <small>
        Your current Luck modifier stays with this spell as your Luck changes. This bonus will be{" "}
        <strong className="dcc-luck-modifier">
          {currentLuckModifier === undefined
            ? "—"
            : currentLuckModifier > 0
              ? "+" + currentLuckModifier
              : currentLuckModifier}
        </strong>
        .
      </small>
    </label>
  );
  const spellStep = !preview && !mercurialPreview && step === "spells";
  const actions = (
    <div className={spellStep ? "dcc-level-buttons dcc-spell-navigation" : "dcc-level-buttons"}>
      {!preview && step !== "class" && (
        <button
          className="secondary-button"
          type="button"
          disabled={busy}
          onClick={() => {
            if (mercurialPreview) {
              setMercurialPreview(undefined);
              return;
            }
            setStep(step === "spells" && choosingFaith ? "deity" : "class");
            setError("");
          }}
        >
          Back
        </button>
      )}
      {preview && (
        <button className="secondary-button" type="button" disabled={busy} onClick={() => setPreview(undefined)}>
          Edit choices
        </button>
      )}
      <button
        className="primary-button"
        type="submit"
        form={formId}
        disabled={
          busy ||
          hp === undefined ||
          !eligible ||
          !definition ||
          !available(String(cls)) ||
          (step === "deity" && !deities.includes(deity)) ||
          (step === "spells" && (incompleteGrants || missingGrant || missingForm || Boolean(invalidStarting)))
        }
      >
        {!preview && choosingFaith && step === "class"
          ? "Pick deity"
          : !preview && step === "class" && wizardStep
            ? promotion
              ? "Pick spells"
              : "Study spells"
            : !preview && (step === "deity" || (laterGrants && step === "class"))
              ? "Pick spells"
              : !preview &&
                  !mercurialPreview &&
                  step === "spells" &&
                  wizardStep &&
                  (learning.length > 0 || (promotion && definition?.promotion.freePatronPair))
                ? "Roll mercurial magic for all spells"
                : !preview && step === "spells"
                  ? "Preview level up"
                  : (sheet.dccBuildLevel === 1 || sheet.dccBuildLevel === 2) && promotion
                    ? preview
                      ? "Confirm class"
                      : "Preview class"
                    : preview
                      ? "Apply level " + preview.level
                      : "Preview level up"}
      </button>
    </div>
  );

  return (
    <Modal
      headerAction={spellStep && actions}
      titleAction={
        spellStep &&
        (wizardStep ? (
          <DccRuleBook label={title(String(cls)) + " spell selection"}>
            <p>{spellSettings(rules.play).studyHelp}</p>
          </DccRuleBook>
        ) : (
          <DccRuleBook label={title(String(cls)) + " spell selection"}>
            <p>{spellSettings(rules.play).grantHelp}</p>
          </DccRuleBook>
        ))
      }
      showEyebrow={Boolean(preview) || step !== "spells"}
      title={
        preview
          ? "Review level " + preview.level + " · " + title(String(cls))
          : mercurialPreview
            ? "Mercurial magic"
            : step === "deity"
              ? "Pick deity"
              : step === "spells" && wizardStep
                ? (promotion ? "Starting spells · " : "Study spells · ") + title(String(cls))
                : step === "spells"
                  ? `${spellLevels.length === 1 ? "Level " + (spellLevels[0].i + 1) + " spells" : "Spell grants"} - ${deity || "Divine"} (${title(alignment)})`
                  : (sheet.dccBuildLevel === 1 || sheet.dccBuildLevel === 2) && promotion
                    ? "Build your level 1 class"
                    : sheet.dccBuildLevel === 2
                      ? "Build your level 2 character"
                      : "Level up"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        id={formId}
        ref={formRef}
        className="core-hero-builder dcc-level-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!preview && step === "class" && (
          <fieldset className="dcc-level-choices" disabled={busy}>
            {dccCurrentLevel(sheet) === undefined && (
              <label>
                Current class level
                <input
                  required
                  type="number"
                  min="1"
                  max={rules.xp.length}
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </label>
            )}
            {level === rules.xp.length && <p>Level {rules.xp.length} is the end of core progression.</p>}
            {level !== undefined && titleCount !== undefined && level >= titleCount && level < rules.xp.length && (
              <label>
                Title for level {level + 1}
                <input maxLength={160} value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} />
              </label>
            )}
            {promotion && !knownRace && (
              <label>
                Funnel ancestry
                <select
                  required
                  value={ancestry}
                  onChange={(e) => {
                    setAncestry(e.target.value as DccAncestry);
                    setChosen("");
                    setLuckySpell("");
                    setSpellOptions([]);
                  }}
                >
                  <option value="">Choose ancestry</option>
                  {Object.keys(rules.creation.ancestries).map((s) => (
                    <option key={s} value={s}>
                      {title(s)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {promotion && ancestry ? (
              <fieldset className="dcc-class-picker">
                <legend>Class</legend>
                {classOptions.length === 0 && <p>No classes are available for this ancestry in this room.</p>}
                <div className="dcc-class-panels">
                  {classOptions.map((key) => (
                    <label key={key} className="dcc-alignment-option">
                      <input
                        type="radio"
                        name="promotion-class"
                        value={key}
                        required
                        checked={cls === key}
                        aria-label={title(key)}
                        aria-describedby={`dcc-caption-${key}`}
                        onChange={() => {
                          setChosen(key);
                          setLuckySpell("");
                          setSpellOptions([]);
                        }}
                      />
                      <strong>{title(key)}</strong>
                      <DccClassPortrait
                        illustration={rules.play?.portraits?.[key]}
                        caption={rules.play?.captions[key]}
                        classKey={key}
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              definition &&
              level !== undefined &&
              level < rules.xp.length && (
                <p>
                  {title(String(cls))} · Level {level} → {level + 1}
                </p>
              )
            )}
            {!knownAlignment && (
              <label>
                Alignment
                <select
                  required
                  value={alignment}
                  onChange={(e) => {
                    setAlignment(e.target.value as DccAlignment);
                    setDeity("");
                    setGrants({});
                    setCustomGrants({});
                  }}
                >
                  <option value="">Choose alignment</option>
                  {alignments.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
            )}
            {promotion && definition?.promotion.luckyWeapon && (
              <label>
                Lucky weapon
                <select required value={weapon} onChange={(e) => setWeapon(e.target.value)}>
                  <option value="">Choose a weapon type</option>
                  {weaponTypes.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
                <LuckyWeaponHelp text={rules.creation.luckyWeaponHelp} modifier={currentLuckModifier} />
              </label>
            )}
            {definition && level !== rules.xp.length && (
              <div className="dcc-hp-roll">
                <label>
                  HP roll · d{definition.hitDie}
                  <output aria-live="polite">{hp ?? "Not rolled"}</output>
                </label>
                <button
                  className="secondary-button"
                  type="button"
                  disabled={hp !== undefined || level === undefined || busy}
                  onClick={() => void rollHp()}
                  aria-label={`Roll d${definition.hitDie}`}
                  title={`Roll d${definition.hitDie}`}
                >
                  Roll <DieIcon sides={definition.hitDie} />
                </button>
              </div>
            )}
            {threshold !== undefined && !survivor && !eligible && (
              <p>
                {(sheet.xp as number) ?? 0} / {threshold} XP
              </p>
            )}
          </fieldset>
        )}
        {!preview && step === "deity" && (
          <DccDeityPicker
            alignment={alignment}
            names={deities}
            markdown={rulesMarkdown}
            selected={deity}
            onSelect={setDeity}
          />
        )}
        {mercurialPreview?.mercurial && (
          <DccMercurialTable rows={mercurialPreview.mercurial} markdown={rulesMarkdown} />
        )}
        {spellStep && wizardStep && wizard && (
          <DccWizardSpellPicker
            data={wizard}
            starting={promotion}
            markdown={rulesMarkdown}
            picks={wizardPicks}
            forms={{
              values: learnedForms,
              choose: (name, form) => setLearnedForms((old) => ({ ...old, [name]: form }))
            }}
            setPicks={setWizardPicks}
            attempt={attemptStudy}
            busy={busy}
            pair={rules.creation.pairedSpells}
            dependent={rules.creation.dependentSpell}
            freePair={definition?.promotion.freePatronPair}
          >
            {learning.map(({ name, rank }) => {
              const update = (value: string) => setLearnedForms((previous) => ({ ...previous, [name]: value }));
              if (patronSlot(name, rank))
                return (
                  <label key={name}>
                    Spell granted by your patron (level {rank})
                    <input
                      maxLength={160}
                      list={`dcc-patron-spells-${rank}`}
                      value={learnedForms[name] ?? ""}
                      placeholder="Choose or enter the judge’s grant"
                      onChange={(e) => update(e.target.value)}
                    />
                    <datalist id={`dcc-patron-spells-${rank}`}>
                      {dccPatronGrants.map(({ patron, spells }) => (
                        <option key={patron} value={spells[rank - 1]}>
                          {patron}
                        </option>
                      ))}
                    </datalist>
                  </label>
                );
              return null;
            })}
            {luckySpellPicker}
          </DccWizardSpellPicker>
        )}
        {!preview && step === "spells" && !wizardStep && (
          <fieldset
            className="dcc-level-choices dcc-class-picker dcc-spell-step"
            aria-label="Spell grants"
            disabled={busy}
          >
            <div className="dcc-spell-toolbar">
              {spellLevels.length > 0 && (
                <label className="dcc-grant-mode">
                  Spells picked by
                  <select value={grantMode} onChange={(event) => setGrantMode(event.target.value)}>
                    <option value="random">Roll randomly</option>
                    <option value="editRandom">Edit random rolls</option>
                    <option value="choose">Choose judge-granted spells</option>
                    <option value="custom">Enter custom grants</option>
                  </select>
                </label>
              )}
            </div>
            {spellLevels.map(({ count, i }) => {
              const selected = selectedAt(i);
              return (
                <section key={i}>
                  {!promotion && (
                    <h3>
                      Level {i + 1} spells · {selected.length} of {count} selected
                    </h3>
                  )}
                  {grantMode === "custom" ? (
                    <label>
                      Judge-granted spells · one per line
                      <textarea
                        required
                        value={customGrants[i] ?? ""}
                        onChange={(event) => setCustomGrants({ ...customGrants, [i]: event.target.value })}
                      />
                    </label>
                  ) : (
                    <>
                      {promotion && grantMode !== "random" && (
                        <small>
                          {selected.length} of {count} selected. Only selected spells will be granted.
                        </small>
                      )}
                      <DccClericSpellList
                        markdown={rulesMarkdown}
                        level={i + 1}
                        names={i === 0 ? rules.clericSpells : undefined}
                        known={knownSpells}
                        choosing={grantMode !== "random"}
                        selected={selected}
                        limit={count}
                        onChange={(next) =>
                          grantMode === "editRandom"
                            ? setEditedRolls({ ...editedRolls, [i]: next })
                            : setGrants({ ...grants, [i]: next })
                        }
                      />
                      {grantMode === "random" && selected.length < count && (
                        <p>Use custom grants to fill the remaining spells.</p>
                      )}
                    </>
                  )}
                </section>
              );
            })}
            {!spellLevels.length && <p>No additional spell slots are available.</p>}
          </fieldset>
        )}
        {preview && (
          <>
            <p>
              <strong>+{preview.hpGain} HP</strong> · Rolled {preview.hpRoll} on d{definition?.hitDie}, Stamina{" "}
              {preview.stamina}, birth augur {preview.augur}.
            </p>
            <div className="dcc-review-tables">
              {(splitAt ? [preview.changes.slice(0, splitAt), preview.changes.slice(splitAt)] : [preview.changes]).map(
                (changes, index) => (
                  <table key={index}>
                    <thead>
                      <tr>
                        <th>Sheet field</th>
                        <th>Before</th>
                        <th>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changes.map((change) => (
                        <tr key={change.key}>
                          <th scope="row">{change.label}</th>
                          <td>{display(change.before)}</td>
                          <td>{display(change.after)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              )}
            </div>
            {!preview.wizard && preview.study.some((group) => group.length) && (
              <details>
                <summary>Spells available to study</summary>
                {preview.study.map(
                  (names, i) =>
                    names.length > 0 && (
                      <p key={i}>
                        <strong>Spell level {i + 1}</strong> · {names.join(", ")}
                      </p>
                    )
                )}
              </details>
            )}
            {preview.notes.length > 0 && (
              <ul>
                {preview.notes.map((note) =>
                  divineWeapons && note === `${rules.creation.notes.divine} ${divineWeapons}` ? (
                    <DccClericReview key={note} weapons={divineWeapons} />
                  ) : (
                    <li key={note}>
                      <DccCitedNote note={note} markdown={rulesMarkdown} roomId={roomId} />
                    </li>
                  )
                )}
              </ul>
            )}
          </>
        )}
        {!wizardStep && luckySpellPicker}
        {error && <p role="alert">{error}</p>}
        {actions}
      </form>
    </Modal>
  );
}
