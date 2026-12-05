import { useState } from "react";
import {
  dccCurrentLevel,
  dccInteger,
  occupationAncestry,
  type DccAlignment,
  type DccAncestry,
  type DccClass,
  type DccAdvancement,
  type DccLevelChoices,
  type DccLevelPreview
} from "@devils-toys/shared";
import { Modal } from "./Modal";
import { api } from "./api";
import "./DccLevelUp.css";

type Sheet = Record<string, unknown>;
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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
  if (level !== undefined && level >= rules.xp.length)
    return <span>Level {rules.xp.length} · End of core progression</span>;
  const target = level === undefined ? undefined : rules.xp[level];
  const survivor = rules.creation.survivorPromotion && gm && level === 0 && xp < rules.xp[0];
  return (
    <div className="dcc-level-action">
      {target !== undefined && (
        <small>
          {xp} / {target} XP
        </small>
      )}
      {editable && (
        <button type="button" disabled={busy || (!survivor && target !== undefined && xp < target)} onClick={onOpen}>
          {survivor ? "Promote funnel survivor" : "Level up"}
        </button>
      )}
    </div>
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
  sheet,
  rules,
  endpoint,
  gm,
  enabledClasses,
  onApplied,
  onClose
}: {
  sheet: Sheet;
  rules: DccAdvancement;
  endpoint: string;
  gm: boolean;
  enabledClasses?: string[];
  onApplied: () => Promise<void>;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState("");
  const level = dccCurrentLevel(sheet) ?? (current ? Number(current) : undefined);
  const promotion = level === 0;
  const knownRace = occupationAncestry(rules, sheet.occupation);
  const [ancestry, setAncestry] = useState<DccAncestry | "">(knownRace ?? "");
  const [chosen, setChosen] = useState<DccClass | "">("");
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
  const [alignment, setAlignment] = useState<DccAlignment | "">(knownAlignment ?? "");
  const titleCount = definition && alignment ? definition.titles[alignment].length : undefined;
  const [deity, setDeity] = useState(String(sheet.deity ?? ""));
  const [weapon, setWeapon] = useState(String(sheet.luckyWeapon ?? ""));
  const [luckySpell, setLuckySpell] = useState("");
  const [spellOptions, setSpellOptions] = useState<string[]>([]);
  const [useGrants, setUseGrants] = useState(false);
  const [grants, setGrants] = useState("");
  const [hp, setHp] = useState("");
  const [customTitle, setCustomTitle] = useState(String(sheet.title ?? ""));
  const [accepted, setAccepted] = useState(false);
  const [seed] = useState(() =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")
  );
  const [preview, setPreview] = useState<DccLevelPreview>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const survivor = rules.creation.survivorPromotion && gm && promotion && (dccInteger(sheet.xp) ?? 0) < rules.xp[0];
  const threshold = level == null ? undefined : rules.xp[level];
  const eligible = threshold !== undefined && ((dccInteger(sheet.xp) ?? 0) >= threshold || (survivor && accepted));
  const available = (c: string) => !enabledClasses || enabledClasses.includes(c);
  const choices = (): DccLevelChoices => ({
    class: cls as DccClass,
    alignment: alignment as DccAlignment,
    ancestry: ancestry || undefined,
    currentLevel: current ? Number(current) : undefined,
    survivor: survivor && accepted,
    hpRoll: hp ? Number(hp) : undefined,
    title: level !== undefined && titleCount !== undefined && level >= titleCount ? customTitle : undefined,
    seed,
    luckyWeapon: promotion && definition?.promotion.luckyWeapon ? weapon : undefined,
    deity: promotion && definition?.rows[0].divineSpells ? deity : undefined,
    luckySpell: promotion && definition?.promotion.luckySpell ? luckySpell : undefined,
    divineGrants:
      promotion && definition?.rows[0].divineSpells && useGrants
        ? grants
            .split("\n")
            .map((n) => n.trim())
            .filter(Boolean)
        : undefined
  });
  async function rollHitDie() {
    const result = await api<{ hpRoll: number }>(endpoint + "/hp-roll", {
      method: "POST",
      body: JSON.stringify({ class: cls })
    });
    setHp(String(result.hpRoll));
    return result.hpRoll;
  }

  async function rollHp() {
    if (busy || !definition) return;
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
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const selection = choices();
      if (!preview && selection.hpRoll === undefined) selection.hpRoll = await rollHitDie();
      const body = JSON.stringify({ choices: selection, confirm: preview?.fingerprint });
      if (preview) {
        await api(endpoint, { method: "POST", body });
        await onApplied();
      } else {
        const result = await api<DccLevelPreview>(endpoint, { method: "POST", body });
        setPreview(result);
        setSpellOptions(result.spells);
      }
    } catch (cause) {
      setError((cause as Error).message);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        preview
          ? "Review level " + preview.level + " · " + title(String(cls))
          : sheet.dccBuildLevel === 1
            ? "Build your level 1 class"
            : "Level up"
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="core-hero-builder dcc-level-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!preview && (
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
                    setHp("");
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
            {promotion && ancestry && classOptions.length !== 1 ? (
              <label>
                Class
                <select
                  required
                  value={chosen}
                  onChange={(e) => {
                    setChosen(e.target.value as DccClass);
                    setHp("");
                    setLuckySpell("");
                    setSpellOptions([]);
                  }}
                >
                  <option value="">Choose class</option>
                  {classOptions.map((s) => (
                    <option key={s} value={s}>
                      {title(s)}
                    </option>
                  ))}
                </select>
              </label>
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
                  }}
                >
                  <option value="">Choose alignment</option>
                  {alignments.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
            )}
            {promotion && definition?.rows[0].divineSpells && alignment && (
              <>
                <label>
                  Deity · {alignment}
                  <select required value={deity} onChange={(e) => setDeity(e.target.value)}>
                    <option value="">Choose deity</option>
                    {rules.deities[alignment].names.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <input type="checkbox" checked={useGrants} onChange={(e) => setUseGrants(e.target.checked)} /> Enter
                  the deity’s specific spell grants
                </label>
                {useGrants && (
                  <label>
                    Granted spells · one per line
                    <textarea value={grants} onChange={(e) => setGrants(e.target.value)} />
                  </label>
                )}
              </>
            )}
            {promotion && definition?.promotion.luckyWeapon && (
              <label>
                Specific lucky weapon
                <input
                  required
                  maxLength={100}
                  placeholder="e.g. Longsword"
                  value={weapon}
                  onChange={(e) => setWeapon(e.target.value)}
                />
                <small>{rules.creation.luckyWeaponHelp}</small>
              </label>
            )}
            {survivor && (
              <label>
                <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> This
                character survived their first adventure. Award {rules.xp[0]} total XP on promotion.
              </label>
            )}
            {definition && level !== rules.xp.length && (
              <div className="dcc-hp-roll">
                <label>
                  HP roll · d{definition.hitDie}
                  <input
                    type="number"
                    min="1"
                    max={definition.hitDie}
                    placeholder="Enter die result"
                    value={hp}
                    onChange={(e) => {
                      setHp(e.target.value);
                      setLuckySpell("");
                    }}
                  />
                </label>
                <button type="button" onClick={() => void rollHp()}>
                  Roll d{definition.hitDie}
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
        {preview && (
          <>
            <p>
              <strong>+{preview.hpGain} HP</strong> · Rolled {preview.hpRoll} on d{definition?.hitDie}, Stamina{" "}
              {preview.stamina}, birth augur {preview.augur}.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Sheet field</th>
                  <th>Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {preview.changes.map((change) => (
                  <tr key={change.key}>
                    <th scope="row">{change.label}</th>
                    <td>{display(change.before)}</td>
                    <td>{display(change.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.study.some((group) => group.length) && (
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
                {preview.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {promotion && definition?.promotion.luckySpell && spellOptions.length > 0 && (
          <label>
            Lucky first-level spell (optional)
            <select
              value={luckySpell}
              onChange={(e) => {
                setLuckySpell(e.target.value);
                setPreview(undefined);
              }}
            >
              <option value="">None</option>
              {spellOptions.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dcc-level-buttons">
          {preview && (
            <button type="button" disabled={busy} onClick={() => setPreview(undefined)}>
              Edit choices
            </button>
          )}
          <button type="submit" disabled={busy || !eligible || !definition || !available(String(cls))}>
            {sheet.dccBuildLevel === 1
              ? preview
                ? "Confirm class"
                : "Preview class"
              : preview
                ? "Apply level " + preview.level
                : "Preview level up"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
