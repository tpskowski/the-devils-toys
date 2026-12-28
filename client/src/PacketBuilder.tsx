import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { generateName, type ResolvedPacketGuide } from "@devils-toys/shared";
import { ArrowLeft, ArrowRight, Check, Dices, X } from "lucide-react";
import { CrewPronouns } from "./CrewPronouns";
import { rollName, packetPrompts } from "./packet-guide";
import { api } from "./api";
import type { BuilderCharacter } from "./CharacterBuilder";
import { clearWizardDraft, useWizardExit, useWizardField } from "./WizardExit";
import {
  needsBookPortrait,
  PacketPortraitGrid,
  PacketPortraitPicker,
  saveStarPortrait,
  syncPacketPortrait,
  StarPortrait
} from "./PacketPortraits";

function readField(character: BuilderCharacter, field: string) {
  if (field === "$name") return character.name === "New character" ? "" : character.name;
  return String(character.sheet[field] ?? "");
}

export function PacketBuilder<C extends BuilderCharacter>({
  roomId,
  draftKey,
  onDiscard,
  character,
  guide,
  rulesMarkdown,
  onCharacter,
  onClose,
  onStandard
}: {
  roomId: number;
  draftKey: string;
  onDiscard?: () => Promise<void>;
  character: C;
  guide: ResolvedPacketGuide;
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
  const { books, fields, nameStep, pronounStep, entriesStep, packetStep } = guide;
  const savedBook = String(character.sheet[guide.field] ?? "");
  const [role, setRole] = useWizardField(draftKey, "packet-guide-book", savedBook, character.creationRevision);
  const [occupied, setOccupied] = useState<ReadonlyMap<string, string>>();
  const unavailable = occupied?.has(role);
  const book = books.find((b) => b.name === role);
  const twin = !!book?.profile.mirror;
  const pages = twin ? guide.pages.filter((p) => p.kind !== "portrait") : guide.pages;
  const namePage = pages.findIndex((p) => p.kind === "identity");
  const movesPage = pages.findIndex((p) => p.kind === "entries");

  const [values, setValues] = useWizardField<Record<string, string>>(
    draftKey,
    "packet-guide-text",
    Object.fromEntries(Object.keys(fields).map((key) => [key, readField(character, fields[key])])),
    character.creationRevision
  );
  const stored = character.sheet[guide.entriesField];
  const cards = Array.isArray(stored) ? stored : [];
  const [chosen, setChosen] = useWizardField<string[]>(
    draftKey,
    "packet-guide-moves",
    book?.moves.filter((m) => cards.some((card) => card.title === m.title)).map((m) => m.title) ?? [],
    character.creationRevision
  );
  const moves = book?.moves.filter((move) => chosen.includes(move.title)) ?? [];
  const complete = moves.length === book?.profile.count;
  const named = !!values[nameStep].trim();
  const [page, setPage] = useState(() => {
    if (!book || !savedBook) return 0;
    const cursor = character.creation?.stepId;
    const index = pages.findIndex(
      (p) =>
        p.step === cursor ||
        p.inputs?.some((i) => i.step === cursor) ||
        (p.kind === "identity" && cursor === pronounStep)
    );
    if (!named && index > namePage) return namePage;
    if (!complete && index > movesPage) return movesPage;
    return Math.max(0, index);
  });
  const current = pages[page];
  const final = page === pages.length - 1;
  const ready = !!book && !unavailable && (page < namePage || named) && (page < movesPage || complete);
  const src = twin || needsBookPortrait(guide, character, role) ? null : character.portraitUrl;
  const feature = book?.fixed.find((c) => c.title === book.profile.noteCard);

  // The sheet pauses background refreshes during edits. Read availability
  // separately so another player's save never overwrites the open draft.
  async function readCast() {
    if (!guide.exclusive) return new Map<string, string>();
    const result = await api<{ occupied: [string, string][] }>(
      "/api/rooms/" + roomId + "/characters?reservedFor=" + character.id
    );
    return new Map(result.occupied);
  }
  useEffect(() => {
    if (!guide.exclusive || page !== 0 || busy) return;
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
  }, [page, busy, roomId, character.id, guide.exclusive]);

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
    const stepId = entriesStep;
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
      if (
        book &&
        !blocked &&
        (latest.creation?.steps[packetStep]?.chosen !== role || latest.sheet[guide.field] !== role)
      ) {
        const switching = !!latest.sheet[guide.field] && latest.sheet[guide.field] !== role;
        await send({ stepId: packetStep, choice: role }, "/roll");
        if (switching) {
          setValues((previous) => ({
            ...previous,
            ...Object.fromEntries(guide.resetSteps.filter((key) => fields[key]).map((key) => [key, ""]))
          }));
        }
      }
      if ((!blocked && twin) || (target === "finish" && !skipPortrait)) {
        try {
          const updated = await syncPacketPortrait(roomId, latest, guide, true);
          if (updated !== latest) {
            latest = updated;
            onCharacter(latest);
          }
        } catch (cause) {
          setPortraitFailed(!twin);
          throw cause;
        }
      }
      for (const key of current.kind === "identity"
        ? [nameStep, pronounStep]
        : (current.inputs ?? []).map((input) => input.step)) {
        const text = values[key].trim();
        if ((key !== nameStep || text) && text !== readField(latest, fields[key])) await send({ stepId: key, text });
      }
      if (book && (current.step === stepId || target === "finish")) {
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
      const destination = pages[typeof target === "number" ? target : page];
      const cursor = target === "standard" && destination.kind === "portrait" ? nameStep : destination.step;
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
  function write(key: string, text: string) {
    setValues((previous) => ({ ...previous, [key]: text }));
  }
  function field(key: string, label: string, placeholder: string, rows = 0) {
    const props = { placeholder, value: values[key], disabled: busy };
    return (
      <label className="packet-guide-field">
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
    <div className="packet-guide-headshot">
      <div>
        <StarPortrait guide={guide} book={role} src={src} />
      </div>
      <h3>{role}</h3>
      {!twin && !final && (
        <button
          type="button"
          className="packet-guide-link"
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
  const twinNote = guide.mirrorHint && <p className="packet-guide-note">{guide.mirrorHint}</p>;
  return (
    <>
      <dialog
        data-appearance={guide.appearance}
        ref={dialog}
        className="packet-guide-dialog packet-guide-wizard"
        aria-labelledby="packet-guide-title"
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
        <header className="packet-guide-heading">
          <small>
            {page === 0 ? guide.title : role} &nbsp; · &nbsp; {page + 1} of {pages.length}
          </small>
          <h2 ref={heading} tabIndex={-1} id="packet-guide-title">
            {current.title}
          </h2>
          <button
            type="button"
            className="packet-guide-close"
            aria-label="Close character creation"
            onClick={requestExit}
            disabled={busy}
          >
            <X />
          </button>
        </header>
        <ol className="packet-guide-steps" aria-label="Creation steps">
          {pages.map((p, i) => (
            <li key={p.step} aria-current={page === i ? "step" : undefined}>
              <button type="button" disabled={busy || i >= page} onClick={() => void move(i)} aria-label={p.label}>
                <span>{i < page ? <Check size={14} /> : i + 1}</span> <b>{p.label}</b>
              </button>
            </li>
          ))}
        </ol>
        <div ref={body} className="packet-guide-body" aria-busy={busy}>
          {page === 0 && (
            <>
              <p>{current.hint}</p>
              <div className="packet-guide-books">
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
                    <div className="packet-guide-book-heading">
                      <div className="packet-guide-book-heart">
                        <StarPortrait guide={guide} book={b.name} />
                      </div>
                      <div>
                        <h3>{b.name}</h3>
                        {occupied?.has(b.name) && <strong>{occupied.get(b.name)}</strong>}
                      </div>
                    </div>
                    <p>{b.intro}</p>
                    {!unavailable && role === b.name && <Check className="packet-guide-selected" size={19} />}
                  </button>
                ))}
              </div>
              {book && !unavailable && savedBook && savedBook !== role ? (
                <p role="status">{guide.changeWarning}</p>
              ) : (
                book && !unavailable && <p className="packet-guide-question">{book.question}</p>
              )}
            </>
          )}
          {current.kind === "portrait" && !twin && (
            <>
              <p>{current.hint}</p>
              <PacketPortraitGrid
                guide={guide}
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
                    onCharacter(await saveStarPortrait<C>(roomId, character, choice));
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
          {current.kind === "identity" && (
            <div className="packet-guide-split">
              {portraitPanel}
              <div className="packet-guide-stack">
                {twin && (
                  <>
                    {twinNote}
                    <p>{book?.profile.identityHint}</p>
                  </>
                )}
                <div className="packet-guide-field">
                  Pronouns (optional)
                  <CrewPronouns
                    audience="cast"
                    label="Pronouns"
                    value={values[pronounStep]}
                    disabled={busy}
                    onChange={(value) => write(pronounStep, value)}
                  />
                </div>
                <div className="packet-guide-name-row">
                  {field(nameStep, "Character name", guide.namePlaceholder)}
                  {(guide.names || guide.generator) && (
                    <button
                      type="button"
                      className="packet-guide-link"
                      disabled={busy}
                      onClick={() => {
                        const name = guide.generator
                          ? generateName(
                              guide.generator,
                              {
                                ...character.sheet,
                                ...Object.fromEntries(Object.entries(fields).map(([step, key]) => [key, values[step]])),
                                [guide.field]: role
                              },
                              values[nameStep]
                            )
                          : rollName(guide.names!, values[pronounStep], values[nameStep]);
                        setRolledName(name);
                        write(nameStep, name);
                      }}
                    >
                      <Dices size={18} aria-hidden="true" />
                      {rolledName && values[nameStep] === rolledName ? "Roll again" : "Roll name"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          {current.kind === "entries" && book && (
            <>
              <p className="packet-guide-question">{book.question}</p>
              {book.profile.entryHint && <p>{book.profile.entryHint}</p>}
              <div className="packet-guide-moves">
                {book.moves.map((m) => {
                  const active = chosen.includes(m.title);
                  return (
                    <button
                      key={m.title}
                      type="button"
                      aria-pressed={active}
                      disabled={busy || (!active && complete && book.profile.count > 1)}
                      onClick={() =>
                        setChosen(
                          active
                            ? chosen.filter((title) => title !== m.title)
                            : book.profile.count === 1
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
          {current.kind === "fields" && book && (
            <div className="packet-guide-stack packet-guide-writing">
              {current.hint && <p>{current.hint}</p>}
              {current.inputs?.map((input) => {
                const key = input.step;
                const lines = input.suggestions
                  ? packetPrompts(rulesMarkdown, input.suggestions, role, input.pick)
                  : [];
                return (
                  <div key={key} className="packet-guide-stack">
                    {input.notes && feature && <p className="packet-guide-note">{feature.text}</p>}
                    {input.notes && <p>{book.profile.prompt}</p>}
                    {!!lines.length &&
                      (input.pick ? (
                        <div className="packet-guide-recaps">
                          {lines.map((line) => (
                            <button
                              key={line}
                              type="button"
                              disabled={busy}
                              aria-pressed={values[key].startsWith(line)}
                              onClick={() => {
                                const old = values[key];
                                const previous = lines.find((p) => old.startsWith(p));
                                write(key, line + "\n" + (previous ? old.slice(previous.length).trimStart() : old));
                              }}
                            >
                              {line}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="packet-guide-note">
                          {lines.map((line) => (
                            <p key={line}>{line}</p>
                          ))}
                        </div>
                      ))}
                    {field(
                      key,
                      input.notes ? feature?.title || book.profile.noteLabel || input.label : input.label,
                      input.placeholder,
                      input.rows
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {final && book && (
            <div className="packet-guide-split">
              {portraitPanel}
              <div className="packet-guide-stack">
                <h3>
                  {values[nameStep]} {values[pronounStep] && <small> · {values[pronounStep]}</small>}
                </h3>

                <p>
                  <strong>{guide.entriesLabel}</strong>
                  <br />
                  {[...book.fixed, ...moves].map((m) => m.title).join(" · ")}
                </p>
                {pages
                  .flatMap((p) => p.inputs ?? [])
                  .map(
                    (input) =>
                      values[input.step] && (
                        <p className="packet-guide-answer" key={input.step}>
                          <strong>
                            {input.notes ? feature?.title || book.profile.noteLabel || input.label : input.label}
                          </strong>
                          <br />
                          {values[input.step]}
                        </p>
                      )
                  )}
                {twin && twinNote}
                <p className="packet-guide-note">{current.hint}</p>
              </div>
            </div>
          )}
        </div>
        {unavailable && (
          <p className="packet-guide-error" role="status">
            {role} is already taken.{" "}
            {page === 0 ? (
              "Choose another option."
            ) : (
              <button className="packet-guide-link" type="button" disabled={busy} onClick={() => void move(0)}>
                Choose another option
              </button>
            )}
          </p>
        )}
        {error && (
          <p className="packet-guide-error" role="alert">
            {error}
            {portraitFailed && (
              <button
                type="button"
                className="packet-guide-link"
                disabled={busy}
                onClick={() => void move("finish", true)}
              >
                Finish without uploading a portrait
              </button>
            )}
          </p>
        )}
        <footer>
          {page > 0 && (
            <button type="button" disabled={busy} className="packet-guide-link" onClick={() => void move(page - 1)}>
              <ArrowLeft size={16} /> Back
            </button>
          )}
          <button type="button" className="packet-guide-link" disabled={busy} onClick={() => void move("standard")}>
            Standard builder
          </button>
          <button
            type="button"
            className="packet-guide-primary"
            disabled={busy || !ready}
            onClick={() => void move(final ? "finish" : page + 1)}
          >
            {busy ? "Saving…" : final ? "Finish character" : "Next"}{" "}
            {current.kind === "entries" && book && (
              <span aria-live="polite" className="packet-guide-count">
                {moves.length}/{book.profile.count}
              </span>
            )}
            {final ? <Check size={17} /> : <ArrowRight size={17} />}
          </button>
        </footer>
        {picker && !twin && (
          <PacketPortraitPicker
            guide={guide}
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
