import { useEffect, useRef, useState } from "react";
import type { CoreContactRequest, CoreFeatView } from "@devils-toys/shared";
import { api } from "./api";

export function CoreFeatPanel({
  roomId,
  revision,
  characterRevision,
  director,
  readOnly
}: {
  roomId: number;
  revision: number;
  characterRevision: number;
  director: boolean;
  readOnly: boolean;
}) {
  const route = `/api/rooms/${roomId}/group/core-feats`;
  const sequence = useRef(0);
  const [view, setView] = useState<CoreFeatView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState("");
  const [excluded, setExcluded] = useState<number[]>([]);
  const [preparation, setPreparation] = useState<"gear" | "information">("gear");
  const [preparedDetail, setPreparedDetail] = useState("");
  const [contact, setContact] = useState("");
  const [contactKind, setContactKind] = useState<CoreContactRequest["kind"]>("cash");
  const [contactCash, setContactCash] = useState(1);
  const [contactDetail, setContactDetail] = useState("");

  function load() {
    const read = ++sequence.current;
    return api<CoreFeatView>(route)
      .then((updated) => {
        if (read === sequence.current) setView(updated);
      })
      .catch((cause: Error) => {
        if (read === sequence.current) setError(cause.message);
      });
  }

  useEffect(() => {
    void load();
    return () => {
      sequence.current += 1;
    };
  }, [route, revision, characterRevision]);

  async function submit(command: Record<string, unknown>) {
    if (!view) return false;
    setBusy(true);
    setError("");
    sequence.current += 1;
    try {
      const updated = await api<CoreFeatView>(route, {
        method: "POST",
        body: JSON.stringify({ ...command, revision: view.revision })
      });
      sequence.current += 1;
      setView(updated);
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      await load();
      return false;
    } finally {
      setBusy(false);
    }
  }

  const hero = view?.yourHero;
  const flow = view?.cashFlow ?? [];
  const contacts = view?.contacts ?? [];
  const canStart = director && !readOnly && view;
  const canAct = !readOnly && hero;
  if (!canStart && !hero?.alwaysPrepared && !hero?.phoneCall && !contacts.length && !error) return null;
  return (
    <fieldset>
      <legend>Core Hero Feats</legend>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {view?.session && (
        <p>
          Session · {view.session.name}
          {view.session.grants.length
            ? ` · Cash Flow: ${view.session.grants.map(({ hero, cash }) => `${hero} +${cash} Cash`).join(", ")}`
            : ""}
        </p>
      )}
      {canStart && (
        <div className="character-sheet-fields">
          <label>
            Session name <input value={session} maxLength={80} onChange={(event) => setSession(event.target.value)} />
          </label>
          {flow.map(({ id, name, cash }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={excluded.includes(id)}
                disabled={busy || cash === 5}
                onChange={(event) =>
                  setExcluded((prior) => (event.target.checked ? [...prior, id] : prior.filter((key) => key !== id)))
                }
              />
              {name} is imprisoned or stranded ({cash} Cash)
            </label>
          ))}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !session.trim()}
            onClick={async () => {
              if (
                await submit({
                  type: "start-session",
                  name: session,
                  excluded: excluded.filter((id) => flow.some((entry) => entry.id === id))
                })
              ) {
                setSession("");
                setExcluded([]);
              }
            }}
          >
            Start session and apply Cash Flow
          </button>
        </div>
      )}
      {canAct && hero.alwaysPrepared && (
        <fieldset>
          <legend>Always Prepared · Quick Action</legend>
          <label>
            Preparation{" "}
            <select
              value={preparation}
              onChange={(event) => setPreparation(event.target.value === "information" ? "information" : "gear")}
            >
              <option value="gear">Retrieve gear</option>
              <option value="information">Reveal information</option>
            </select>
          </label>
          <label>
            {preparation === "gear" ? "Prepared gear" : "Prepared information"}
            <input value={preparedDetail} maxLength={160} onChange={(event) => setPreparedDetail(event.target.value)} />
          </label>
          <button
            type="button"
            className="secondary-button"
            disabled={busy || hero.adrenaline < 1 || !preparedDetail.trim()}
            onClick={async () => {
              if (
                await submit({
                  type: "prepare",
                  expectedAdrenaline: hero.adrenaline,
                  kind: preparation,
                  detail: preparedDetail
                })
              )
                setPreparedDetail("");
            }}
          >
            Use Always Prepared · 1 Adrenaline
          </button>
        </fieldset>
      )}
      {canAct && hero.phoneCall && (
        <fieldset>
          <legend>I’ll Make a Phone Call · Full Turn</legend>
          <label>
            Contact <input value={contact} maxLength={80} onChange={(event) => setContact(event.target.value)} />
          </label>
          <label>
            Request{" "}
            <select
              value={contactKind}
              onChange={(event) => setContactKind(event.target.value as CoreContactRequest["kind"])}
            >
              <option value="cash">Cash</option>
              <option value="information">Information</option>
              <option value="favor">Favor</option>
              <option value="ride">Ride</option>
            </select>
          </label>
          {contactKind === "cash" ? (
            <label>
              Cash requested
              <select value={contactCash} onChange={(event) => setContactCash(Number(event.target.value))}>
                {[1, 2, 3].map((cash) => (
                  <option key={cash} value={cash}>
                    {cash}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Request details{" "}
              <input value={contactDetail} maxLength={160} onChange={(event) => setContactDetail(event.target.value)} />
            </label>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={
              busy || hero.adrenaline < 1 || !contact.trim() || (contactKind !== "cash" && !contactDetail.trim())
            }
            onClick={async () => {
              const request =
                contactKind === "cash"
                  ? { kind: contactKind, contact, amount: contactCash }
                  : { kind: contactKind, contact, detail: contactDetail };
              if (await submit({ type: "phone", expectedAdrenaline: hero.adrenaline, request })) {
                setContact("");
                setContactDetail("");
              }
            }}
          >
            Call contact · 1 Adrenaline
          </button>
        </fieldset>
      )}
      {contacts.length > 0 && (
        <ul aria-label="Contacts due at next Time-Out">
          {contacts.map(({ id, hero, request }) => (
            <li key={id}>
              {hero} · {request.contact} · {request.kind === "cash" ? `${request.amount} Cash` : request.detail} · Next
              Time-Out
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
