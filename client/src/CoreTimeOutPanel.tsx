import { useEffect, useRef, useState } from "react";
import {
  CORE_DIFFICULTIES,
  CORE_TIME_OUT_ACTIONS,
  CORE_TIME_OUT_LABELS,
  coreDifficultyLabel,
  type CoreDifficulty,
  type CoreTimeOutAction,
  type CoreTimeOutCommand,
  type CoreTimeOutView
} from "@devils-toys/shared";
import { api } from "./api";
import { CoreTimeOutOrder, CoreTimeOutSeller } from "./CoreTimeOutShopping";

export function CoreTimeOutPanel({
  roomId,
  revision,
  characterRevision,
  director,
  readOnly,
  onOpenDice
}: {
  roomId: number;
  revision: number;
  characterRevision: number;
  director: boolean;
  readOnly: boolean;
  onOpenDice?: () => void;
}) {
  const route = `/api/rooms/${roomId}/group/core-time-out`;
  const request = useRef(0);
  const [view, setView] = useState<CoreTimeOutView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showdown, setShowdown] = useState(false);
  const [newDay, setNewDay] = useState(false);
  const [kind, setKind] = useState<CoreTimeOutAction>("investigate");
  const [detail, setDetail] = useState("");
  const [healingOption, setHealingOption] = useState("");
  const [confideCondition, setConfideCondition] = useState("");
  const [listenerId, setListenerId] = useState("");
  const [repairName, setRepairName] = useState("");
  const [repairDifficulty, setRepairDifficulty] = useState<CoreDifficulty | "">("");

  useEffect(() => {
    const read = ++request.current;
    void api<CoreTimeOutView>(route)
      .then((current) => {
        if (read === request.current) setView(current);
      })
      .catch((cause: Error) => {
        if (read === request.current) setError(cause.message);
      });
    return () => {
      request.current += 1;
    };
  }, [route, revision, characterRevision]);

  const scene = view?.scene;
  const actor = scene?.heroes.find(({ id }) => id === view?.yourHeroId);
  const healOptions =
    view?.healing.flatMap(({ id, name, conditions }) =>
      conditions.map(({ key, label }) => ({
        value: `${id}:${key}`,
        id,
        key,
        label: `${name} · ${label}`
      }))
    ) ?? [];
  const heal = healOptions.find(({ value }) => value === healingOption);
  const listeners = scene?.heroes.filter(({ id, remaining }) => id !== actor?.id && remaining > 0) ?? [];
  const pending =
    scene?.confidences?.filter(({ speakerId, listenerId }) => speakerId === actor?.id || listenerId === actor?.id) ??
    [];
  const confide = view?.confide?.find(({ key }) => key === confideCondition);
  const listener = listeners.find(({ id }) => String(id) === listenerId);

  async function submit(command: CoreTimeOutCommand) {
    setBusy(true);
    setError("");
    request.current += 1;
    try {
      const updated = await api<CoreTimeOutView>(route, {
        method: "POST",
        body: JSON.stringify({
          ...command,
          ...(command.type === "start" ? {} : { sceneId: scene?.id, revision: scene?.revision })
        })
      });
      request.current += 1;
      setView(updated);
      if (command.type === "start") {
        setShowdown(false);
        setNewDay(false);
      }
      if (command.type === "record") setDetail("");
      if (command.type === "heal") setHealingOption("");
      if (command.type === "add-repair") {
        setRepairName("");
        setRepairDifficulty("");
      }
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      try {
        setView(await api<CoreTimeOutView>(route));
      } catch {
        // Keep the action error visible. A later room update can refresh the scene.
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!scene && !director && !error) return null;
  const done = Boolean(scene?.heroes.every(({ remaining }) => remaining === 0));
  const extend = Boolean(
    scene?.heroes.length &&
    !scene.showdown &&
    !view?.heatLocked &&
    done &&
    scene.heroes.every((hero) => hero.extend) &&
    (view?.heat === undefined || view.heat < 12)
  );

  return (
    <fieldset>
      <legend>Time-Out</legend>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {!scene && director && !readOnly && view && (
        <div className="character-sheet-fields">
          <label>
            <input type="checkbox" checked={showdown} onChange={(event) => setShowdown(event.target.checked)} /> Opening
            of the Showdown
          </label>
          <label>
            <input type="checkbox" checked={newDay} onChange={(event) => setNewDay(event.target.checked)} /> Start a new
            recovery day
          </label>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void submit({ type: "start", showdown, newDay })}
          >
            Call Time-Out
          </button>
        </div>
      )}
      {scene && (
        <>
          <p>
            {scene.shot || "Current Shot"} · {scene.allowance} actions per Hero
            {view?.heat !== undefined && ` · Heat ${view.heat}`}
          </p>
          <ul>
            {scene.heroes.map((hero) => (
              <li key={hero.id}>
                <strong>{hero.name}</strong> · {hero.remaining} left{hero.extend ? " · Agrees to extend" : ""}
                {hero.contactArrivals?.length ? (
                  <ul aria-label="Contact arrivals">
                    {hero.contactArrivals.map((detail, index) => (
                      <li key={index}>{detail}</li>
                    ))}
                  </ul>
                ) : null}
                {hero.actions.length > 0 && (
                  <ul>
                    {hero.actions.map(({ kind, detail }, index) => (
                      <li key={index}>
                        {CORE_TIME_OUT_LABELS[kind]}
                        {detail && ` · ${detail}`}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {!readOnly && actor && actor.remaining > 0 && (
            <div className="character-sheet-fields">
              <label>
                Time-Out action
                <select value={kind} onChange={(event) => setKind(event.target.value as CoreTimeOutAction)}>
                  {CORE_TIME_OUT_ACTIONS.map((action) => (
                    <option key={action} value={action}>
                      {CORE_TIME_OUT_LABELS[action]}
                    </option>
                  ))}
                </select>
              </label>
              {kind === "heal" ? (
                <label>
                  Marked Condition
                  <select value={healingOption} onChange={(event) => setHealingOption(event.target.value)}>
                    <option value="">Choose a Condition</option>
                    {healOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : kind === "shop" ? (
                <CoreTimeOutOrder
                  key={scene.id}
                  shop={scene.shop}
                  shopping={view?.shopping}
                  busy={busy}
                  submit={submit}
                />
              ) : (
                <label>
                  Details <input value={detail} maxLength={160} onChange={(event) => setDetail(event.target.value)} />
                </label>
              )}
              {kind !== "shop" && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || (kind === "heal" && !heal)}
                  onClick={() => {
                    if (kind !== "heal") void submit({ type: "record", kind, detail });
                    else if (heal) void submit({ type: "heal", targetId: heal.id, condition: heal.key });
                  }}
                >
                  Use action
                </button>
              )}
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void submit({ type: "pass" })}
              >
                Pass remaining actions
              </button>
            </div>
          )}
          {!readOnly && view?.hasSupportingTreatment && onOpenDice && (
            <button type="button" className="secondary-button" onClick={onOpenDice}>
              Roll to treat a Supporting Character
            </button>
          )}
          {!readOnly && view?.hasHeroHealingRoll && onOpenDice && (
            <button type="button" className="secondary-button" onClick={onOpenDice}>
              Roll to heal a Hero
            </button>
          )}
          {!readOnly &&
            Boolean(view?.confide?.length && listeners.length) &&
            !pending.some(({ speakerId }) => speakerId === actor?.id) && (
              <fieldset>
                <legend>Confide in a Hero</legend>
                <label>
                  Condition to discuss
                  <select value={confide?.key ?? ""} onChange={(event) => setConfideCondition(event.target.value)}>
                    <option value="">Choose a Condition</option>
                    {view?.confide?.map(({ key, label }) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Listener
                  <select value={listener?.id ?? ""} onChange={(event) => setListenerId(event.target.value)}>
                    <option value="">Choose a Hero</option>
                    {listeners.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || !confide || !listener}
                  onClick={() => {
                    if (confide && listener)
                      void submit({ type: "ask-to-confide", listenerId: listener.id, condition: confide.key });
                  }}
                >
                  Invite listener
                </button>
              </fieldset>
            )}
          {!readOnly &&
            pending.map(({ id, speakerId, listenerId }) => (
              <div key={id}>
                {speakerId === actor?.id ? (
                  <p>Waiting for {scene.heroes.find(({ id }) => id === listenerId)?.name} to answer.</p>
                ) : (
                  <>
                    <p>{scene.heroes.find(({ id }) => id === speakerId)?.name} wants to confide in you.</p>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void submit({ type: "answer-confide", id, accept: true })}
                    >
                      Listen and spend one action
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void submit({ type: "answer-confide", id, accept: false })}
                    >
                      Decline invitation
                    </button>
                  </>
                )}
              </div>
            ))}
          {!readOnly && view?.hasRideRepair && onOpenDice && (
            <button type="button" className="secondary-button" onClick={onOpenDice}>
              Roll to repair a Ride
            </button>
          )}
          {((director && !readOnly) || Boolean(scene.repairs?.length)) && (
            <fieldset>
              <legend>Object repairs</legend>
              {scene.repairs?.length ? (
                <ul>
                  {scene.repairs.map(({ id, name, difficulty, repairedBy }) => (
                    <li key={id}>
                      <strong>{name}</strong>
                      {repairedBy
                        ? ` · Repaired by ${repairedBy}`
                        : difficulty
                          ? ` · ${coreDifficultyLabel(difficulty)} Focus + Fix`
                          : " · One Fixing action"}
                      {!readOnly && !repairedBy && !difficulty && Boolean(actor?.remaining) && (
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={busy}
                          onClick={() => void submit({ type: "fix-object", id })}
                        >
                          Repair {name}
                        </button>
                      )}
                      {!readOnly && director && !repairedBy && (
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={busy}
                          onClick={() => void submit({ type: "remove-repair", id })}
                        >
                          Withdraw {name}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              {!readOnly && view?.hasObjectRepairRoll && onOpenDice && (
                <button type="button" className="secondary-button" onClick={onOpenDice}>
                  Roll to repair an object
                </button>
              )}
              {director && !readOnly && (
                <div className="character-sheet-fields">
                  <label>
                    Object to repair
                    <input value={repairName} maxLength={100} onChange={(event) => setRepairName(event.target.value)} />
                  </label>
                  <label>
                    Repair difficulty
                    <select
                      value={repairDifficulty}
                      onChange={(event) => setRepairDifficulty(event.target.value as CoreDifficulty | "")}
                    >
                      <option value="">No roll required</option>
                      {CORE_DIFFICULTIES.map((difficulty) => (
                        <option key={difficulty} value={difficulty}>
                          {coreDifficultyLabel(difficulty)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy || !repairName.trim()}
                    onClick={() =>
                      void submit({ type: "add-repair", name: repairName, difficulty: repairDifficulty || undefined })
                    }
                  >
                    List repair
                  </button>
                </div>
              )}
            </fieldset>
          )}
          {!readOnly && !scene.showdown && !view?.heatLocked && actor && (
            <label>
              <input
                type="checkbox"
                checked={actor.extend}
                disabled={busy}
                onChange={(event) => void submit({ type: "vote", agree: event.target.checked })}
              />
              Agree to extend Time-Out
            </label>
          )}
          {!readOnly && director && (
            <div className="character-sheet-fields">
              <CoreTimeOutSeller
                key={scene.id}
                shop={scene.shop}
                catalogue={view?.shopping?.catalogue ?? []}
                sharedRides={view?.shopping?.sharedRides ?? []}
                personalRidesToPrice={view?.shopping?.personalRidesToPrice ?? []}
                busy={busy}
                submit={submit}
              />
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void submit({ type: "new-recovery-day" })}
              >
                Advance recovery day
              </button>
              {!scene.showdown && !view?.heatLocked && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || !extend}
                  onClick={() => void submit({ type: "extend" })}
                >
                  Extend Time-Out{view?.heatEnabled !== false && " (+1 Heat)"}
                </button>
              )}
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !done}
                onClick={() => void submit({ type: "end" })}
              >
                End Time-Out
              </button>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
