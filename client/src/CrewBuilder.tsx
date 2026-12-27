import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Cigarette,
  Dices,
  DoorOpen,
  Flame,
  Gem,
  Glasses,
  Heart,
  Plus,
  Sparkles,
  Swords,
  X
} from "lucide-react";
import type { CharacterItem, ResolvedCreationDefinition } from "@devils-toys/shared";
import type { BuilderCharacter } from "./CharacterBuilder";
import { clearWizardDraft, useWizardExit, useWizardField } from "./WizardExit";
import { api } from "./api";
import { findRuleExcerpt } from "./rules";
import { heistNameLists, suggestHeistName } from "./crew-names";
import { CrewEmblem, CrewPersonality, CrewPortrait } from "./CrewProfile";
import { CrewPortraitPicker, crewPortraitSource, syncCrewPortrait } from "./CrewPortraitPicker";
import { CrewPronouns } from "./CrewPronouns";
import "./CrewBuilder.css";

const entrancePrompt = "Choose a style to reveal your entrance question.";
const basePages = [
  {
    id: "role",
    label: "Role",
    title: "Choose your role",
    prompt: "Every specialist brings one bonus item to the job."
  },
  { id: "style", label: "Style", title: "Make an entrance", prompt: "How does the crew remember you?" },
  {
    id: "number",
    label: "Personality",
    title: "Heart or head?",
    prompt: "Go low for E•MO•TIONS or high for Swords. One number guides both."
  },
  {
    id: "name",
    label: "Name & pronouns",
    title: "Introduce yourself",
    prompt: "Give the crew a heist name and tell them how to refer to you."
  },
  {
    id: "goal",
    label: "Character goal",
    title: "Choose your goal",
    prompt: "What do you want, even if the crew leaves empty-handed?"
  }
];

const leaderPages = [
  ...basePages,
  {
    id: "kit",
    label: "Accessory",
    title: "Pick something cool",
    prompt: "What’s the one item that makes you look like the Leader?"
  }
];
const accessoryIcons = new Map([
  ["Cigar", Cigarette],
  ["Sunglasses", Glasses],
  ["Lighter", Flame]
]);
const accessories = [...accessoryIcons.keys()];
const grifterPages = [
  ...basePages,
  {
    id: "kit",
    label: "Pocketknife",
    title: "Pick your pocketknife",
    prompt: "What does the Grifter have tucked up their sleeve?"
  }
];
const knives = ["Pocketknife", "Laser pocketknife"];

function KnifeArt({ laser }: { laser: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 148 100" className="crew-knife-art">
      <ellipse cx="74" cy="50" rx="64" ry="38" fill={laser ? "#ffb6d8" : "#91efdc"} transform="rotate(-15 74 50)" />
      <g stroke="currentColor" strokeWidth="3" strokeLinejoin="round" transform="rotate(-24 74 50)">
        {laser ? (
          <>
            <path d="M69 42h61l10 7-10 7H69Z" fill="#ff3984" />
            <path d="M73 49h56" stroke="white" strokeLinecap="round" />
          </>
        ) : (
          <>
            <path d="M67 40h45l25 5q-13 18-42 18H67Z" fill="#fffaf1" />
            <path d="M74 56h22q18 0 32-7" stroke="#938ad5" fill="none" />
            <path d="M89 47h17" strokeLinecap="round" />
          </>
        )}
        <rect x="11" y="38" width="65" height="26" rx="13" fill={laser ? "#9274eb" : "#ff618f"} />
        <circle cx="62" cy="51" r="6" fill="#ffdd72" />
        <path d="M23 46h21" stroke="white" strokeLinecap="round" />
        <path d="M94 9v18m-9-9h18M43 72v12m-6-6h12" strokeLinecap="round" />
      </g>
    </svg>
  );
}

// The first edition of the package listed these in a paragraph. Its players
// can use the illustrated choices without reinstalling the system.
const goalIcons = new Map([
  ["Steal an item of great value", Gem],
  ["Break into a secure location", DoorOpen],
  ["Get into a fight", Swords],
  ["Trick/seduce someone", Heart]
]);

export function crewGoals(markdown: string, query = "Character Goal") {
  const section = findRuleExcerpt(markdown, query);
  const options = Array.from(section.matchAll(/^[-*] +(.+)$/gm), (match) => match[1].trim());
  return options.length ? options : [...goalIcons.keys()];
}

// Use the book's packets, prompts and catalogue. Leave other editions and
// extensions with the full builder when this layout cannot cover them.
export function crewSteps(definition: ResolvedCreationDefinition) {
  const byId = new Map(definition.steps.map((entry) => [entry.step.id, entry]));
  function packet(id: string) {
    const entry = byId.get(id);
    if (
      entry?.step.kind === "packet" &&
      !entry.step.dice &&
      entry.step.into?.field === id &&
      entry.options?.length &&
      entry.options.every((option) => !option.tables.length)
    )
      return entry.options;
  }
  const roles = packet("role");
  const styles = packet("style");
  const numbers = packet("number");
  const kit = byId.get("kit")?.step;
  const name = byId.get("name")?.step;
  const pronouns = byId.get("pronouns")?.step;
  const goal = byId.get("goal")?.step;
  if (
    !roles?.every((option) => option.gear.length === 1) ||
    !styles ||
    numbers?.map((option) => option.name).join() !== "2,3,4,5" ||
    kit?.kind !== "grant" ||
    kit.items?.length !== 3 ||
    kit.roll?.length ||
    kit.listKey !== "gear" ||
    kit.reviewFrom?.join() !== "role" ||
    name?.kind !== "text" ||
    name.field !== "$name" ||
    pronouns?.kind !== "text" ||
    pronouns.field !== "pronouns" ||
    goal?.kind !== "text" ||
    goal.field !== "goal" ||
    definition.steps.some(
      ({ step }) => !step.optional && !["role", "style", "number", "kit", "name", "pronouns", "goal"].includes(step.id)
    )
  )
    return;
  return { roles, styles, kit: kit.items, name, pronouns, goal };
}

export function CrewBuilder<C extends BuilderCharacter>({
  draftKey,
  onDiscard,
  character,
  roomId,
  steps,
  rulesMarkdown,
  itemCatalogue,
  onCharacter,
  onClose,
  onStandard
}: {
  character: C;
  draftKey: string;
  onDiscard?: () => Promise<void>;
  roomId: number;
  steps: NonNullable<ReturnType<typeof crewSteps>>;
  rulesMarkdown: string;
  itemCatalogue: Readonly<Record<string, CharacterItem[]>>;
  onCharacter: (character: C) => void;
  onClose: () => void;
  onStandard: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const savedRole = String(character.sheet.role ?? "");
  const savedStyle = String(character.sheet.style ?? "");
  const savedNumber = String(character.sheet.number ?? "");
  const savedPronouns = String(character.sheet.pronouns ?? "");
  const [role, setRole] = useWizardField(draftKey, "role", savedRole, savedRole);
  const [style, setStyle] = useWizardField(draftKey, "style", savedStyle, savedStyle);
  const [pickingPortrait, setPickingPortrait] = useState(false);
  const [number, setNumber] = useWizardField(draftKey, "number", savedNumber || "3", savedNumber);
  const [name, setName] = useWizardField(
    draftKey,
    "name",
    character.name === "New character" ? "" : character.name,
    character.name
  );
  const nameLists = useMemo(() => heistNameLists(rulesMarkdown), [rulesMarkdown]);
  const [rolledName, setRolledName] = useState(false);
  const [pronouns, setPronouns] = useWizardField(draftKey, "pronouns", savedPronouns, savedPronouns);
  const suggestions = useMemo(
    () => crewGoals(rulesMarkdown, steps.goal.rulesQuery),
    [rulesMarkdown, steps.goal.rulesQuery]
  );
  const savedGoal = String(character.sheet.goal ?? "");
  const goalPreset = useWizardField(draftKey, "preset", suggestions.includes(savedGoal) ? savedGoal : "", savedGoal);
  const goalCustom = useWizardField(draftKey, "custom", suggestions.includes(savedGoal) ? "" : savedGoal, savedGoal);
  const goal = goalPreset[0] || goalCustom[0].trim();
  const leader = role === "The Leader";
  const grifter = role === "The Grifter";
  const pages = leader ? leaderPages : grifter ? grifterPages : basePages;
  const savedKit = character.creation?.steps.kit;
  const savedItemId = savedKit?.candidates?.[0]?.itemId;
  const savedAccessory = savedItemId === "boy-problems/something-cool" ? (savedKit?.chosen ?? "") : "";
  const savedKnife = savedItemId === "boy-problems/pocketknife" ? (savedKit?.chosen ?? "") : "";
  const [knife, setKnife] = useWizardField(draftKey, "knife", savedKnife, savedKnife);
  const itemPreset = useWizardField(
    draftKey,
    "itemPreset",
    accessories.includes(savedAccessory) ? savedAccessory : "",
    savedAccessory
  );
  const itemCustom = useWizardField(
    draftKey,
    "itemCustom",
    accessories.includes(savedAccessory) ? "" : savedAccessory,
    savedAccessory
  );
  const accessory = itemPreset[0] || itemCustom[0].trim();
  const bonus = leader ? accessory : grifter && knives.includes(knife) ? knife : "";
  const specialist = steps.roles.find((option) => option.name === role);
  const entrance = steps.styles.find((option) => option.name === style);
  const [page, setPage] = useState(() => {
    const cursor = character.creation?.stepId;
    if (!character.sheet.role || !specialist || cursor === "role") return 0;
    if (!entrance || cursor === "style") return 1;
    if (!character.sheet.number || cursor === "number") return 2;
    if ((leader || grifter) && cursor === "kit" && name.trim() && goal) return 5;
    return cursor === "goal" && name.trim() ? 4 : 3;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = pages[page];
  const final = page === pages.length - 1;
  const pickingItem = current.id === "kit";
  const [preset, setPreset] = pickingItem ? itemPreset : goalPreset;
  const [custom, setCustom] = pickingItem ? itemCustom : goalCustom;
  const ready = [Boolean(specialist), Boolean(entrance), true, Boolean(name.trim()), Boolean(goal), Boolean(bonus)][
    page
  ];
  const catalogue = Object.values(itemCatalogue).flat();
  const kit = steps.kit.map((id) => catalogue.find((item) => item.id === id)?.label ?? id);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [page]);

  // Each successful request updates the existing draft, including on a partial
  // failure. Retrying a grant replaces the writes of that step on the server.
  async function move(target: number | "close" | "standard" | "finish") {
    if (busy) return;
    setBusy(true);
    setError("");
    let latest = character;
    const path = "/api/rooms/" + roomId + "/characters/" + character.id + "/creation";
    async function send(body?: Record<string, unknown>, suffix = "") {
      const result = await api<{ character: C }>(path + suffix, {
        method: suffix ? "POST" : "PATCH",
        body: JSON.stringify({ ...body, revision: latest.creationRevision })
      });
      latest = result.character;
      onCharacter(latest);
    }
    async function choose(stepId: string, choice: string) {
      if (choice && (latest.creation?.steps[stepId]?.chosen !== choice || latest.sheet[stepId] !== choice))
        await send({ stepId, choice }, "/roll");
    }
    try {
      if (page === 0 && specialist) {
        await choose("role", role);
        const updated = await syncCrewPortrait(roomId, latest);
        if (updated !== latest) {
          latest = updated;
          onCharacter(latest);
        }
      }
      if (page === 1 && entrance) await choose("style", style);
      if (page === 2) await choose("number", number);
      if (current.id === "name") {
        if (name.trim() && name.trim() !== latest.name) await send({ stepId: "name", text: name.trim() });
        if (pronouns.trim() !== String(latest.sheet.pronouns ?? ""))
          await send({ stepId: "pronouns", text: pronouns.trim() });
      }
      if (current.id === "goal" && goal !== String(latest.sheet.goal ?? "")) await send({ stepId: "goal", text: goal });
      if (pickingItem && target !== "finish" && bonus !== (leader ? savedAccessory : savedKnife))
        await send({ stepId: "kit", choice: bonus || undefined, deferIfFull: target !== "standard" }, "/roll");
      if (target === "finish") {
        // An earlier draft may have been edited on the sheet.
        await choose("role", role);
        await send({ stepId: "kit", choice: bonus || undefined }, "/roll");
        const candidates = latest.creation?.steps.kit?.candidates;
        if (candidates?.length !== 1) throw new Error("Check the role item in the standard builder before finishing.");
        await send({ stepId: "kit", take: [candidates[0].text] });
        await send(undefined, "/finish");
        clearWizardDraft(draftKey);
        onClose();
        return;
      }
      const stepId = pages[typeof target === "number" ? target : page].id;
      if (latest.creation?.stepId !== stepId) await send({ stepId });
      clearWizardDraft(draftKey);
      if (target === "standard") onStandard();
      else if (target === "close") onClose();
      else setPage(target);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const { requestExit, exitDialog } = useWizardExit({
    onKeep: () => move("close"),
    onDiscard
  });
  return (
    <dialog
      className="crew-wizard"
      ref={dialog}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) {
          event.preventDefault();
          requestExit();
        }
      }}
      aria-labelledby="crew-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) requestExit();
      }}
    >
      <div className="crew-banner">
        <div className="crew-imprint">
          <span>Boy Problems</span> Crew file &nbsp; / &nbsp; 0{page + 1} of 0{pages.length}
        </div>
        <button
          type="button"
          className="crew-close"
          disabled={busy}
          title="Close character creation"
          aria-label="Close character creation"
          onClick={requestExit}
        >
          <X />
        </button>
        <h2 id="crew-title" ref={heading} tabIndex={-1}>
          {current.title}
        </h2>
        <p>{current.prompt}</p>
      </div>
      <ol className="crew-progress" aria-label="Creation steps">
        {pages.map(({ id, label }, index) => (
          <li key={id} aria-current={page === index ? "step" : undefined}>
            <button type="button" disabled={busy || index >= page} onClick={() => void move(index)}>
              {index < page ? <Check size={14} /> : <span>0{index + 1}</span>}
              {label}
            </button>
          </li>
        ))}
      </ol>
      <div className="crew-body" ref={body}>
        {page === 0 && (
          <div className="crew-roles">
            {steps.roles.map((option) => (
              <button
                type="button"
                disabled={busy}
                key={option.name}
                aria-pressed={option.name === role}
                onClick={() => setRole(option.name)}
              >
                <CrewPortrait role={option.name} />
                <span className="crew-pick">
                  <Check size={16} />
                </span>
                <strong>{option.name}</strong>
                <small>
                  <Plus size={12} />
                  {option.gear[0].split(" (")[0]}
                </small>
              </button>
            ))}
          </div>
        )}
        {(current.id === "style" || current.id === "name" || current.id === "goal" || pickingItem) && (
          <div className="crew-split">
            <div className="crew-pass">
              <div className="crew-pass-image">
                {character.portraitUrl ? (
                  <img
                    className="crew-pass-photo"
                    alt="Character portrait"
                    src={crewPortraitSource(character.portraitFilename, character.portraitUrl)}
                  />
                ) : (
                  <CrewPortrait role={role} />
                )}
                {current.id === "style" && (
                  <button
                    type="button"
                    className={character.portraitUrl ? "crew-change-portrait" : "crew-pick-portrait"}
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => setPickingPortrait(true)}
                    aria-label={character.portraitUrl ? "Change portrait" : "Pick a portrait"}
                    title={character.portraitUrl ? "Change portrait" : "Pick a portrait"}
                  >
                    {character.portraitUrl ? <ArrowLeftRight size={18} aria-hidden="true" /> : "Pick a portrait"}
                  </button>
                )}
              </div>
              {style && <CrewEmblem style={style} />}
              <div className="crew-pass-caption">
                {current.id !== "style" && <small>{[style, role, number].join("  /  ")}</small>}
                <strong aria-live="polite">{page !== 1 ? name.trim() || "Your heist name" : role}</strong>
                {current.id === "style" ? (
                  <p className="crew-entrance" aria-live="polite">
                    {entrance?.prose || entrancePrompt}
                  </p>
                ) : (
                  <p>{pronouns}</p>
                )}
              </div>
              {current.id === "style" && (
                /* Size the card for the longest prompt. Shorter captions leave more room for the portrait. */
                <div className="crew-pass-caption crew-pass-measure" aria-hidden="true">
                  <strong>{role}</strong>
                  <p>
                    {[entrancePrompt, ...steps.styles.map((option) => option.prose)].map((text, index) => (
                      <span key={index}>{text}</span>
                    ))}
                  </p>
                </div>
              )}
            </div>
            {page === 1 ? (
              <div className="crew-styles">
                {steps.styles.map((option) => (
                  <button
                    type="button"
                    disabled={busy}
                    key={option.name}
                    aria-pressed={style === option.name}
                    onClick={() => setStyle(option.name)}
                  >
                    <CrewEmblem style={option.name} />
                    <strong>{option.name}</strong>
                    {style === option.name && <Check size={18} />}
                  </button>
                ))}
              </div>
            ) : pickingItem && grifter ? (
              <div className="crew-styles crew-knives" role="group" aria-label="Pocketknife">
                {knives.map((option, index) => (
                  <button
                    type="button"
                    key={option}
                    disabled={busy}
                    aria-pressed={knife === option}
                    onClick={() => setKnife(option)}
                  >
                    <KnifeArt laser={index === 1} />
                    <strong>{index === 0 ? "Regular pocketknife" : option}</strong>
                    {knife === option && <Check size={19} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            ) : current.id === "goal" || pickingItem ? (
              <div className="crew-styles crew-goals" role="group" aria-label={current.label}>
                {(pickingItem ? accessories : suggestions).map((option, index) => {
                  const Icon = (pickingItem ? accessoryIcons : goalIcons).get(option) ?? Sparkles;
                  return (
                    <button
                      type="button"
                      key={option}
                      disabled={busy}
                      aria-pressed={option === preset}
                      onClick={() => setPreset(option)}
                    >
                      <span className="crew-emblem" data-print={index}>
                        <Icon aria-hidden="true" />
                      </span>
                      <span>{option}</span>
                      {option === preset && <Check size={19} aria-hidden="true" />}
                    </button>
                  );
                })}
                <label className={custom.trim() && !preset ? "crew-custom active" : "crew-custom"}>
                  <span className="crew-emblem" data-print="4" aria-hidden="true">
                    <svg viewBox="0 0 24 24" stroke="currentColor" strokeLinejoin="round">
                      <path d="M12 1l2.3 6 5.8-3-2.9 5.8L23 12l-5.8 2.2 2.9 5.8-5.8-3L12 23l-2.3-6-5.8 3 2.9-5.8L1 12l5.8-2.2L3.9 4l5.8 3Z" />
                    </svg>
                  </span>
                  <input
                    type="text"
                    aria-label={pickingItem ? "Custom accessory" : "Custom goal"}
                    maxLength={pickingItem ? 200 : 2000}
                    value={custom}
                    disabled={busy}
                    placeholder={pickingItem ? "Bring your own accessory" : "Write your own goal"}
                    onFocus={() => {
                      if (custom.trim()) setPreset("");
                    }}
                    onChange={(event) => {
                      setPreset("");
                      setCustom(event.target.value);
                    }}
                  />
                  {custom.trim() && !preset && <Check size={19} aria-hidden="true" />}
                </label>
              </div>
            ) : (
              <div className="crew-details">
                <div className="crew-name">
                  <label htmlFor="crew-heist-name">Heist name</label>
                  <input
                    id="crew-heist-name"
                    maxLength={80}
                    value={name}
                    autoComplete="off"
                    disabled={busy}
                    placeholder={steps.name.placeholder}
                    onChange={(event) => {
                      setName(event.target.value);
                      setRolledName(false);
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setName(suggestHeistName(nameLists, name));
                      setRolledName(true);
                    }}
                  >
                    <Dices size={18} aria-hidden="true" />
                    {rolledName ? "Roll again" : "Roll name"}
                  </button>
                </div>
                <div className="crew-pronoun-field">
                  {steps.pronouns.label}
                  <CrewPronouns label={steps.pronouns.label} value={pronouns} disabled={busy} onChange={setPronouns} />
                </div>
                <div className="crew-kit">
                  <strong>Your kit</strong>
                  <ul>
                    {[...kit, bonus || specialist?.gear[0]].map((item, index) => (
                      <li key={index}>
                        <Check size={14} />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}
        {page === 2 && <CrewPersonality id="crew-personality" value={number} onChange={busy ? undefined : setNumber} />}
      </div>
      {error && (
        <p className="crew-error" role="alert">
          {error}{" "}
          <button type="button" onClick={onClose}>
            Return to sheet
          </button>
        </p>
      )}
      <div className="crew-footer">
        {page > 0 && (
          <button type="button" className="crew-back" disabled={busy} onClick={() => void move(page - 1)}>
            <ArrowLeft /> Back
          </button>
        )}
        <button
          type="button"
          className="crew-standard"
          disabled={busy}
          onClick={() => void move("standard")}
          title="Open all steps, skip or finish early"
        >
          Standard builder
        </button>
        <button
          type="button"
          className="crew-next"
          disabled={busy || !ready}
          onClick={() => void move(final ? "finish" : page + 1)}
        >
          {final ? (
            <>
              Finish character <Sparkles />
            </>
          ) : (
            <>
              Next <ArrowRight />
            </>
          )}
        </button>
      </div>
      {exitDialog}
      {pickingPortrait && (
        <CrewPortraitPicker
          roomId={roomId}
          character={character}
          role={role}
          onCharacter={({ portraitFilename, portraitUrl }) =>
            onCharacter({ ...character, portraitFilename, portraitUrl })
          }
          onClose={() => setPickingPortrait(false)}
        />
      )}
    </dialog>
  );
}
