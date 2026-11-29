import { useEffect, useRef, useState } from "react";
import {
  CORE_PLAN_B_LABELS,
  CORE_PLAN_B_OPTIONS,
  type CorePlanBCommand,
  type CorePlanBOption,
  type CorePlanBView
} from "@devils-toys/shared";
import { api } from "./api";

interface PlanBResponse {
  view: CorePlanBView;
  revision: number;
}

export function CorePlanBPanel({
  roomId,
  refresh,
  actorRefresh,
  readOnly = false,
  savingGroup = false
}: {
  roomId: number;
  refresh: number;
  actorRefresh?: number;
  readOnly?: boolean;
  savingGroup?: boolean;
}) {
  const route = `/api/rooms/${roomId}/group/core-plan-b`;
  const request = useRef(0);
  const [response, setResponse] = useState<PlanBResponse>();
  const [choice, setChoice] = useState<CorePlanBOption>();
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function load() {
    const seq = ++request.current;
    return api<PlanBResponse>(route).then((updated) => {
      if (seq === request.current) setResponse(updated);
    });
  }

  useEffect(() => {
    void load().catch((cause: Error) => setError(cause.message));
    return () => {
      request.current += 1;
    };
  }, [route, refresh, actorRefresh]);

  async function send(command: CorePlanBCommand) {
    if (!response) return;
    setBusy(true);
    setError("");
    request.current += 1;
    try {
      const result = await api<PlanBResponse>(route, {
        method: "POST",
        body: JSON.stringify({ ...command, revision: response.revision })
      });
      request.current += 1;
      setResponse(result);
      if (command.type === "solo" || command.type === "propose") setDescription("");
    } catch (cause) {
      setError((cause as Error).message);
      void load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const view = response?.view;
  const available = CORE_PLAN_B_OPTIONS.filter((option) => !view?.spent.includes(option));
  const selected = choice && available.includes(choice) ? choice : available[0];
  const canActivate = view?.heroName && !view.lockedOut && !view.shotSpent && !readOnly;
  const disabled = busy || savingGroup;

  return (
    <fieldset className="core-plan-b">
      <legend>Plan B</legend>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {view &&
        (view.replaced ? (
          <p>Use the table’s rules for the selected replacement Plan Bs.</p>
        ) : !view.mission || !view.shot ? (
          <p>Set the Mission and Current Shot on the Mission sheet to track Plan B.</p>
        ) : (
          <>
            <p>
              {view.mission} · {view.shot}
            </p>
            {view.shotSpent && <p role="status">This Shot has used its Plan B.</p>}
            {view.lockedOut && <p>{view.heroName} used a Plan B alone and can’t activate another in this campaign.</p>}
            <ul aria-label="Plan B availability">
              {CORE_PLAN_B_OPTIONS.map((option) => (
                <li key={option}>
                  {CORE_PLAN_B_LABELS[option]} · {view.spent.includes(option) ? "Spent" : "Available"}
                </li>
              ))}
            </ul>
            {view.history.length > 0 && (
              <ul aria-label="Plan B history">
                {view.history.map((use) => (
                  <li key={use.option}>
                    {CORE_PLAN_B_LABELS[use.option]} · {use.shot} · {use.beneficiary ?? "Group"} · {use.description}
                  </li>
                ))}
              </ul>
            )}
            {view.proposal && (
              <div>
                <p>
                  <strong>{CORE_PLAN_B_LABELS[view.proposal.option]}</strong> · {view.proposal.description}
                </p>
                <ul aria-label="Plan B agreement">
                  {view.proposal.voters.map((voter, index) => (
                    <li key={index}>
                      {voter.name} · {voter.agreed ? "Agrees" : "Awaiting agreement"}
                    </li>
                  ))}
                </ul>
                {canActivate && (
                  <label>
                    <input
                      type="checkbox"
                      checked={view.proposal.yourVote}
                      disabled={disabled}
                      onChange={(event) => void send({ type: "vote", agree: event.target.checked })}
                    />
                    Agree to Plan B
                  </label>
                )}
                {!readOnly && view.proposal.canCancel && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={disabled}
                    onClick={() => void send({ type: "cancel" })}
                  >
                    Withdraw proposal
                  </button>
                )}
              </div>
            )}
            {canActivate && selected && (
              <div className="character-sheet-fields">
                <label>
                  Plan B option
                  <select value={selected} onChange={(event) => setChoice(event.target.value as CorePlanBOption)}>
                    {available.map((option) => (
                      <option key={option} value={option}>
                        {CORE_PLAN_B_LABELS[option]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  What happens?
                  <input value={description} maxLength={280} onChange={(event) => setDescription(event.target.value)} />
                </label>
                {!view.proposal && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={disabled || !description.trim()}
                    onClick={() => void send({ type: "propose", option: selected, description })}
                  >
                    Propose to group
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={disabled || !description.trim()}
                  onClick={() => void send({ type: "solo", option: selected, description })}
                >
                  Activate alone
                </button>
                <p>Activating alone benefits your Hero and gives up future Plan B activations this campaign.</p>
              </div>
            )}
          </>
        ))}
    </fieldset>
  );
}
