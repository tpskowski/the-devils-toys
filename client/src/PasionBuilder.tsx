import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { occupiedPlaybooks, type RoomStar } from "./pasion";
import { ArrowLeft, ArrowRight, Check, Dices, X } from "lucide-react";
import { CrewPronouns } from "./CrewPronouns";
import { rollStarName } from "./pasion-names";
import { api } from "./api";
import type { BuilderCharacter } from "./CharacterBuilder";
import { clearWizardDraft, useWizardExit, useWizardField } from "./WizardExit";
import { playbookPrompts, scriptFields, twinBook, type PasionBooks, type ScriptField } from "./pasion";
import {
  needsBookPortrait,
  PasionPortraitGrid,
  PasionPortraitPicker,
  saveStarPortrait,
  syncPasionPortrait,
  StarPortrait
} from "./PasionPortraits";

const allPages = [
  { id: "playbook", label: "Playbook", title: "Choose your playbook", fields: [] },
  { id: "portrait", label: "Portrait", title: "Pick a portrait", fields: [] },
  { id: "name", label: "Name", title: "Who’s in the opening credits?", fields: ["name", "pronouns"] },
  { id: "look", label: "Look", title: "Ready for your close-up?", fields: ["look"] },
  { id: "starting-cards", label: "Moves", title: "Choose your moves", fields: [] },
  { id: "role", label: "Role", title: "Find your place in the show", fields: ["role", "feature"] },
  { id: "relationships", label: "Cast", title: "Connect the cast", fields: ["relationships", "backstory"] },
  { id: "last-time-on", label: "Recap", title: "Last Time On…", fields: ["last-time-on"] },
  { id: "curtain-up", label: "Review", title: "Roll the opening credits", fields: [] }
] satisfies { id: string; label: string; title: string; fields: ScriptField[] }[];

function readField(character: BuilderCharacter, key: ScriptField) {
  const field = scriptFields[key];
  if (field === "$name") return character.name === "New character" ? "" : character.name;
  return String(character.sheet[field] ?? "");
}

export function PasionBuilder<C extends BuilderCharacter>({
  roomId,
  draftKey,
  onDiscard,
  character,
  books,
  rulesMarkdown,
  onCharacter,
  onClose,
  onStandard
}: {
  roomId: number;
  draftKey: string;
  onDiscard?: () => Promise<void>;
  character: C;
  books: PasionBooks;
  rulesMarkdown: string;
  onCharacter: (character: C) => void;
  onClose: () => void;
  onStandard: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [picker, setPicker] = useState(false);
  const [savingPortrait, setSavingPortrait] = useState("");
  const [rolledName, setRolledName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [portraitFailed, setPortraitFailed] = useState(false);
  const savedBook = String(character.sheet.playbook ?? "");
  const [role, setRole] = useWizardField(draftKey, "pasion-book", savedBook, character.creationRevision);
  const [occupied, setOccupied] = useState<ReadonlyMap<string, string>>();
  const unavailable = occupied?.has(role);
  const book = books.find((b) => b.name === role);
  const twin = role === twinBook;
  const pages = twin ? allPages.filter((p) => p.id !== "portrait") : allPages;
  const namePage = pages.findIndex((p) => p.id === "name");
  const movesPage = pages.findIndex((p) => p.id === "starting-cards");
  const prompts = playbookPrompts(rulesMarkdown, role);
  const [values, setValues] = useWizardField<Record<string, string>>(
    draftKey,
    "pasion-text",
    Object.fromEntries((Object.keys(scriptFields) as ScriptField[]).map((key) => [key, readField(character, key)])),
    character.creationRevision
  );
  const cards = Array.isArray(character.sheet.cards) ? character.sheet.cards : [];
  const [chosen, setChosen] = useWizardField<string[]>(
    draftKey,
    "pasion-moves",
    book?.moves.filter((m) => cards.some((card) => card.title === m.title)).map((m) => m.title) ?? [],
    character.creationRevision
  );
  const moves = book?.moves.filter((move) => chosen.includes(move.title)) ?? [];
  const complete = moves.length === book?.profile.moves;
  const named = !!values.name.trim();
  const [page, setPage] = useState(() => {
    if (!book || !savedBook) return 0;
    const cursor = character.creation?.stepId;
    const step = cursor === "session-zero" && !twin ? "portrait" : cursor;
    const index = pages.findIndex((p) => p.id === step || p.fields.some((field) => field === step));
    if (!named && index > namePage) return namePage;
    if (!complete && index > movesPage) return movesPage;
    return Math.max(0, index);
  });
  const current = pages[page];
  const final = page === pages.length - 1;
  const ready = !!book && !unavailable && (page < namePage || named) && (page < movesPage || complete);
  const src = twin || needsBookPortrait(character, role) ? null : character.portraitUrl;
  const feature = book?.fixed.find((c) => c.title === book.profile.feature);

  // The sheet pauses background refreshes during edits. Read availability
  // separately so another player's save never overwrites the open draft.
  async function readCast() {
    const result = await api<{ occupied: [string, string][] } | { characters: RoomStar[] }>(
      "/api/rooms/" + roomId + "/characters?playbooksFor=" + character.id
    );
    return "occupied" in result ? new Map(result.occupied) : occupiedPlaybooks(result.characters, roomId, character.id);
  }
  useEffect(() => {
    if (page !== 0 || busy) return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      try {
        const cast = await readCast();
        if (!cancelled) setOccupied(cast);
      } catch {
        // Keep the last result. Next checks again before writing.
      }
      if (!cancelled) timer = window.setTimeout(refresh, 4000);
    }
    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [page, busy, roomId, character.id]);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    body.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [page]);

  async function move(target: number | "standard" | "close" | "finish", skipPortrait = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    setPortraitFailed(false);
    let latest = character;
    const path = "/api/rooms/" + roomId + "/characters/" + character.id;
    async function send(body?: Record<string, unknown>, suffix = "") {
      const result = await api<{ character: C }>(path + "/creation" + suffix, {
        method: suffix ? "POST" : "PATCH",
        body: JSON.stringify({ ...body, revision: latest.creationRevision })
      });
      latest = result.character;
      onCharacter(latest);
    }
    const stepId = "starting-cards";
    async function retract() {
      const grant = latest.creation?.steps[stepId];
      if (grant?.applied && !grant.skipped) await send({ stepId, skip: true });
    }
    try {
      let blocked = unavailable;
      if (book && (page === 0 || target === "finish")) {
        const cast = await readCast();
        setOccupied(cast);
        blocked = cast.has(role);
        if (blocked && (target === "finish" || target === 1)) return;
      }
      if (book && !blocked && (latest.creation?.steps.playbook?.chosen !== role || latest.sheet.playbook !== role)) {
        const switching = !!latest.sheet.playbook && latest.sheet.playbook !== role;
        await send({ stepId: "playbook", choice: role }, "/roll");
        if (switching) {
          setValues((previous) => ({ ...previous, feature: "", "last-time-on": "" }));
          // Older servers leave the previous playbook's writes on the sheet.
          await retract();
          for (const key of ["feature", "last-time-on"] as const) {
            if (readField(latest, key)) await send({ stepId: key, text: "" });
          }
        }
      }
      if ((!blocked && twin) || (target === "finish" && !skipPortrait)) {
        try {
          const updated = await syncPasionPortrait(roomId, latest, true);
          if (updated !== latest) {
            latest = updated;
            onCharacter(latest);
          }
        } catch (cause) {
          setPortraitFailed(!twin);
          throw cause;
        }
      }
      for (const key of current.fields) {
        const text = values[key].trim();
        if ((key !== "name" || text) && text !== readField(latest, key)) await send({ stepId: key, text });
      }
      if (book && (current.id === stepId || target === "finish")) {
        const grant = latest.creation?.steps[stepId];
        const entry = [...book.fixed, ...moves].map((c) => c.raw);
        if (grant?.skipped || !entry.every((raw) => grant?.candidates?.some((c) => c.text === raw))) {
          await retract();
          await send({ stepId }, "/roll");
        }
        await send({ stepId, entry });
      }
      if (target === "finish") {
        await send(undefined, "/finish");
        clearWizardDraft(draftKey);
        onClose();
        return;
      }
      // Portraits use the upload route. The existing introductory rules step
      // is a safe resume marker once the draft has a playbook.
      const destination = pages[typeof target === "number" ? target : page].id;
      const cursor = destination === "portrait" ? (target === "standard" ? "name" : "session-zero") : destination;
      if (latest.creation?.stepId !== cursor) await send({ stepId: cursor });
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
  const { requestExit, exitDialog } = useWizardExit({ onKeep: () => move("close"), onDiscard });
  function write(key: ScriptField, text: string) {
    setValues((previous) => ({ ...previous, [key]: text }));
  }
  function field(key: ScriptField, label: string, placeholder: string, rows = 0) {
    const props = { placeholder, value: values[key], disabled: busy };
    return (
      <label className="pasion-field">
        {label}
        {rows ? (
          <textarea {...props} rows={rows} onChange={(e) => write(key, e.target.value)} />
        ) : (
          <input {...props} onChange={(e) => write(key, e.target.value)} />
        )}
      </label>
    );
  }
  const portraitPanel = (
    <div className="pasion-headshot">
      <div>
        <StarPortrait book={role} src={src} />
      </div>
      <h3>{role}</h3>
      {!twin && !final && (
        <button
          type="button"
          className="pasion-link"
          disabled={busy}
          aria-haspopup="dialog"
          onClick={() => setPicker(true)}
        >
          Change portrait
        </button>
      )}
      {final && <p>{book?.question}</p>}
    </div>
  );
  const twinNote = (
    <p className="pasion-note">
      You won’t choose a portrait during creation. After you finish, use <strong>Pick your twin</strong> on your sheet
      to mirror their portrait.
    </p>
  );
  return (
    <>
      <dialog
        ref={dialog}
        className="pasion-dialog pasion-wizard"
        aria-labelledby="pasion-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) requestExit();
        }}
        onMouseDown={(e) => {
          if (!busy && e.target === e.currentTarget) {
            e.preventDefault();
            requestExit();
          }
        }}
      >
        <header className="pasion-heading">
          <small>
            {page === 0 ? "Pasión de las Pasiones" : role} &nbsp; · &nbsp; {page + 1} of {pages.length}
          </small>
          <h2 ref={heading} tabIndex={-1} id="pasion-title">
            {current.title}
          </h2>
          <button
            type="button"
            className="pasion-close"
            aria-label="Close character creation"
            onClick={requestExit}
            disabled={busy}
          >
            <X />
          </button>
        </header>
        <ol className="pasion-steps" aria-label="Creation steps">
          {pages.map((p, i) => (
            <li key={p.id} aria-current={page === i ? "step" : undefined}>
              <button type="button" disabled={busy || i >= page} onClick={() => void move(i)} aria-label={p.label}>
                <span>{i < page ? <Check size={14} /> : i + 1}</span> <b>{p.label}</b>
              </button>
            </li>
          ))}
        </ol>
        <div ref={body} className="pasion-body" aria-busy={busy}>
          {page === 0 && (
            <>
              <p>Agree on a playset and boundaries with your group. Choose a playbook no one else has taken.</p>
              <div className="pasion-books">
                {books.map((b) => (
                  <button
                    key={b.name}
                    type="button"
                    aria-pressed={!unavailable && role === b.name}
                    disabled={busy || occupied?.has(b.name)}
                    data-occupied={occupied?.get(b.name)}
                    onClick={() => {
                      if (role !== b.name) {
                        setRole(b.name);
                        setChosen([]);
                      }
                    }}
                  >
                    <div className="pasion-book-heading">
                      <div className="pasion-book-heart">
                        <StarPortrait book={b.name} />
                      </div>
                      <div>
                        <h3>{b.name}</h3>
                        {occupied?.has(b.name) && <strong>{occupied.get(b.name)}</strong>}
                      </div>
                    </div>
                    <p>{b.intro}</p>
                    {!unavailable && role === b.name && <Check className="pasion-selected" size={19} />}
                  </button>
                ))}
              </div>
              {book && !unavailable && savedBook && savedBook !== role && (values.feature || values["last-time-on"]) ? (
                <p role="status">Changing playbooks clears your previous moves, feature notes and opening recap.</p>
              ) : (
                book && !unavailable && <p className="pasion-question">{book.question}</p>
              )}
            </>
          )}
          {current.id === "portrait" && !twin && (
            <>
              <p>Keep the playbook portrait or choose another face. You can change it later on your sheet.</p>
              <PasionPortraitGrid
                book={role}
                character={character}
                saving={savingPortrait}
                disabled={busy}
                onSelect={async (choice) => {
                  if (busy || character.portraitFilename === choice.filename) return;
                  setBusy(true);
                  setSavingPortrait(choice.filename);
                  setError("");
                  try {
                    onCharacter(await saveStarPortrait<C>(roomId, character.id, choice));
                  } catch (cause) {
                    setError((cause as Error).message);
                  } finally {
                    setSavingPortrait("");
                    setBusy(false);
                  }
                }}
              />
            </>
          )}
          {current.id === "name" && (
            <div className="pasion-split">
              {portraitPanel}
              <div className="pasion-stack">
                {twin && (
                  <>
                    {twinNote}
                    <p>
                      Ask a willing player or agree on a prominent NPC with the MC. Pick a name similar to your twin’s.
                    </p>
                  </>
                )}
                <div className="pasion-field">
                  Pronouns (optional)
                  <CrewPronouns
                    audience="cast"
                    label="Pronouns"
                    value={values.pronouns}
                    disabled={busy}
                    onChange={(value) => write("pronouns", value)}
                  />
                </div>
                <div className="pasion-name-row">
                  {field("name", "Character name", "As it appears in the credits")}
                  <button
                    type="button"
                    className="pasion-link"
                    disabled={busy}
                    onClick={() => {
                      const name = rollStarName(values.pronouns, values.name);
                      setRolledName(name);
                      write("name", name);
                    }}
                  >
                    <Dices size={18} aria-hidden="true" />
                    {rolledName && values.name === rolledName ? "Roll again" : "Roll name"}
                  </button>
                </div>
              </div>
            </div>
          )}
          {current.id === "look" && (
            <div className="pasion-writing">
              {field("look", "Your look", "What stands out when the camera moves in?", 5)}
            </div>
          )}
          {current.id === "starting-cards" && book && (
            <>
              <p className="pasion-question">{book.question}</p>
              {twin && <p>Twin Tied requires a player character as your twin.</p>}
              <div className="pasion-moves">
                {book.moves.map((m) => {
                  const active = chosen.includes(m.title);
                  return (
                    <button
                      key={m.title}
                      type="button"
                      aria-pressed={active}
                      disabled={busy || (!active && complete && book.profile.moves > 1)}
                      onClick={() =>
                        setChosen(
                          active
                            ? chosen.filter((title) => title !== m.title)
                            : book.profile.moves === 1
                              ? [m.title]
                              : [...chosen, m.title]
                        )
                      }
                    >
                      <h3>
                        {m.title}
                        {active && <Check size={18} />}
                      </h3>
                      <p>{m.text}</p>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {current.id === "role" && book && (
            <div className="pasion-stack pasion-writing">
              <p>
                Introduce your character and meet the supporting cast. The MC assigns each player a different role
                question from the playset.
              </p>
              {field("role", "Your role", "Which part do you play in this story?")}
              {feature && <p className="pasion-note">{feature.text}</p>}
              <p>{book.profile.prompt}</p>
              {field(
                "feature",
                feature?.title || (twin ? "Your twin" : "Character notes (optional)"),
                "Names, promises and secrets",
                3
              )}
            </div>
          )}
          {current.id === "relationships" && (
            <div className="pasion-stack pasion-writing">
              <p>Read each prompt aloud. Fill in another player’s character if possible, or use an NPC.</p>
              <div className="pasion-note">
                {prompts.connections.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
              {field("relationships", "Relationships", "Name and relationship, one per line", 3)}
              {field(
                "backstory",
                "Backstory",
                "Answer your playset’s bottom lines, role question and previous episode prompts.",
                4
              )}
            </div>
          )}
          {current.id === "last-time-on" && (
            <div className="pasion-stack pasion-writing">
              <p>Choose a prompt and check with everyone involved. Describe the scene the audience saw last time.</p>
              <div className="pasion-recaps">
                {prompts.recaps.map((line) => (
                  <button
                    key={line}
                    type="button"
                    disabled={busy}
                    aria-pressed={values["last-time-on"].startsWith(line)}
                    onClick={() => {
                      const old = values["last-time-on"];
                      const previous = prompts.recaps.find((p) => old.startsWith(p));
                      const details = previous ? old.slice(previous.length).trimStart() : old;
                      write("last-time-on", line + "\n" + details);
                    }}
                  >
                    {line}
                  </button>
                ))}
              </div>
              {field("last-time-on", "Your opening recap", "Prompt number and a short scene", 3)}
            </div>
          )}
          {final && book && (
            <div className="pasion-split">
              {portraitPanel}
              <div className="pasion-stack">
                <h3>
                  {values.name} {values.pronouns && <small> · {values.pronouns}</small>}
                </h3>
                {values.look && <p>{values.look}</p>}
                <p>
                  <strong>Starting cards</strong>
                  <br />
                  {[...book.fixed, ...moves].map((m) => m.title).join(" · ")}
                </p>
                {(["role", "feature", "relationships", "backstory", "last-time-on"] as const).map(
                  (key, i) =>
                    values[key] && (
                      <p className="pasion-answer" key={key}>
                        <strong>
                          {
                            [
                              "Role",
                              book.profile.feature || (twin ? "Twin" : "Notes"),
                              "Relationships",
                              "Backstory",
                              "Last Time On"
                            ][i]
                          }
                        </strong>
                        <br />
                        {values[key]}
                      </p>
                    )
                )}
                {twin && twinNote}
                <p className="pasion-note">
                  Tick your first recap number on the finished sheet. Leave all four marked condition slots empty.
                </p>
              </div>
            </div>
          )}
        </div>
        {unavailable && (
          <p className="pasion-error" role="status">
            {role} is already in the cast.{" "}
            {page === 0 ? (
              "Choose another playbook."
            ) : (
              <button className="pasion-link" type="button" disabled={busy} onClick={() => void move(0)}>
                Choose another playbook
              </button>
            )}
          </p>
        )}
        {error && (
          <p className="pasion-error" role="alert">
            {error}
            {portraitFailed && (
              <button type="button" className="pasion-link" disabled={busy} onClick={() => void move("finish", true)}>
                Finish without uploading a portrait
              </button>
            )}
          </p>
        )}
        <footer>
          {page > 0 && (
            <button type="button" disabled={busy} className="pasion-link" onClick={() => void move(page - 1)}>
              <ArrowLeft size={16} /> Back
            </button>
          )}
          <button type="button" className="pasion-link" disabled={busy} onClick={() => void move("standard")}>
            Standard builder
          </button>
          <button
            type="button"
            className="pasion-primary"
            disabled={busy || !ready}
            onClick={() => void move(final ? "finish" : page + 1)}
          >
            {busy ? "Saving…" : final ? "Finish character" : "Next"}{" "}
            {current.id === "starting-cards" && book && (
              <span aria-live="polite" className="pasion-count">
                {moves.length}/{book.profile.moves}
              </span>
            )}
            {final ? <Check size={17} /> : <ArrowRight size={17} />}
          </button>
        </footer>
        {picker && !twin && (
          <PasionPortraitPicker
            roomId={roomId}
            character={character}
            book={role}
            onClose={() => setPicker(false)}
            onCharacter={onCharacter}
          />
        )}
      </dialog>
      {exitDialog}
    </>
  );
}
