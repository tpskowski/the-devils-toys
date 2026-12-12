import { useEffect, useRef, useState } from "react";
import {
  chaseStartingSpeed,
  CORE_CHASE_SPECIAL_IDS,
  CORE_CHASE_SPECIALS,
  CORE_DIFFICULTIES,
  coreDifficultyLabel,
  type CoreChaseSetup,
  type CoreChaseSpecial,
  type CoreChaseView,
  type CoreDifficulty
} from "@devils-toys/shared";
import { api } from "./api";

interface ChaseResponse {
  chase?: CoreChaseView;
  chases: CoreChaseView[];
  setup?: CoreChaseSetup;
}

export function CoreChasePanel({
  roomId,
  refresh,
  actorRefresh,
  director,
  readOnly
}: {
  roomId: number;
  refresh: number;
  actorRefresh: number;
  director: boolean;
  readOnly: boolean;
}) {
  const route = `/api/rooms/${roomId}/group/core-chase`;
  const request = useRef(0);
  const [data, setData] = useState<ChaseResponse>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [name, setName] = useState("");
  const [need, setNeed] = useState(10);
  const [showNeed, setShowNeed] = useState(false);
  const [chaseId, setChaseId] = useState<string>();
  const [useRides, setUseRides] = useState(false);
  const [rideAssignments, setRideAssignments] = useState<Record<number, number>>({});
  const [drivers, setDrivers] = useState<Record<number, number>>({});
  const [selected, setSelected] = useState<number[]>();
  const [speedModifier, setSpeedModifier] = useState(0);
  const [hotBoxes, setHotBoxes] = useState<number[]>([]);
  const [eraseAtZero, setEraseAtZero] = useState(false);
  const [difficulty, setDifficulty] = useState<CoreDifficulty>("critical");
  const [countdown, setCountdown] = useState(3);
  const [action, setAction] = useState("");
  const [cost, setCost] = useState(1);
  const [specialAction, setSpecialAction] = useState<CoreChaseSpecial | "custom">("fiery-rain");
  const [specialRide, setSpecialRide] = useState<number>();
  const [repairHero, setRepairHero] = useState<number>();

  function load() {
    const seq = ++request.current;
    return api<ChaseResponse>(route).then((next) => {
      if (seq === request.current) setData(next);
    });
  }
  useEffect(() => {
    void load().catch((cause: Error) => setError(cause.message));
    return () => {
      request.current += 1;
    };
  }, [route, refresh, actorRefresh]);

  const chases = data?.chases ?? [];
  const chase =
    chases.find(({ id }) => id === chaseId) ?? chases.find((entry) => !entry.result && entry.yourHeroId) ?? data?.chase;
  const setup = data?.setup;
  const heroes = setup?.heroes.filter(({ id }) => !selected || selected.includes(id)).map(({ id }) => id) ?? [];
  const crews = useRides
    ? (setup?.rides ?? []).flatMap((ride) => {
        const riders = heroes.filter((id) => rideAssignments[id] === ride.id);
        return riders.length
          ? [{ rideId: ride.id, name: ride.name, speed: ride.speed, heroes: riders, driverId: drivers[ride.id] }]
          : [];
      })
    : [];
  const validCrews =
    !useRides ||
    (crews.reduce((total, crew) => total + crew.heroes.length, 0) === heroes.length &&
      crews.every(({ heroes, driverId }) => heroes.includes(driverId)));
  const rescue = chase?.rideRescue;
  const driverFeats = chase?.driverFeats;
  const active = chase && !chase.result && !rescue;
  const nextTurn = chase?.turn === "action" ? "Reaction" : "Action";
  const movingRides = chase?.rides.filter(({ status }) => !status) ?? [];
  const special = specialAction === "custom" ? undefined : CORE_CHASE_SPECIALS[specialAction];
  const aimAtRide = special && ["driver", "crew", "repair"].includes(special.target);
  const showTarget = aimAtRide || (special?.target === "any" && movingRides.length > 0);
  const chosenRide =
    movingRides.find(({ id }) => id === specialRide) ??
    (aimAtRide && movingRides.length === 1 ? movingRides[0] : undefined);
  const repairOptions = chase?.heroes.filter(({ id }) => chosenRide?.heroes.includes(id)) ?? [];
  const yourChoice = chase?.special?.driverChoice && chase.special.heroes.includes(chase.yourHeroId ?? 0);

  async function send(type: string, values: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    request.current += 1;
    try {
      const updated = await api<ChaseResponse>(route, {
        method: "POST",
        body: JSON.stringify({
          type,
          ...(type === "start" ? {} : { chaseId: chase?.id, version: chase?.version }),
          ...values
        })
      });
      request.current += 1;
      setData(updated);
      if (type === "start") {
        setShowSetup(false);
        setChaseId(updated.chases.find(({ id }) => !chases.some((prior) => prior.id === id))?.id);
        setSelected(undefined);
        setUseRides(false);
        setRideAssignments({});
        setDrivers({});
        setName("");
        setSpeedModifier(0);
      }
      if (type === "spend") setAction("");
    } catch (cause) {
      setError((cause as Error).message);
      void load().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  if (!chase && !director && !error) return null;
  return (
    <fieldset>
      <legend>Chase</legend>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {chases.length > 1 && (
        <label>
          Chase objective
          <select
            value={chase?.id ?? ""}
            onChange={(event) => {
              setChaseId(event.target.value);
              setDifficulty("critical");
              setCountdown(3);
              setAction("");
              setCost(1);
              setSpecialRide(undefined);
              setRepairHero(undefined);
            }}
          >
            {chases.map(({ id, name, result }) => (
              <option key={id} value={id}>
                {name}
                {result ? ` · ${result}` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {chase && (
        <>
          <p
            role="status"
            data-turn={!chase.result ? "current" : undefined}
            data-state={chase.result ? (chase.result === "won" ? "success" : "failure") : undefined}
          >
            <strong>{chase.name}</strong> ·{" "}
            {chase.result
              ? chase.result === "won"
                ? "Won"
                : "Lost"
              : `${chase.turn === "action" ? "Action" : "Reaction"} Turn ${chase.actionTurn}`}
            {` · Speed ${chase.speed} · Need ${chase.filled}`}
            {chase.need !== undefined && ` of ${chase.need}`}
            {chase.countdown !== undefined && (
              <span
                data-ui="countdown"
                data-state={chase.countdown <= 1 ? "warning" : undefined}
              >{` · Countdown ${chase.countdown}`}</span>
            )}
            {chase.actionDeadline !== undefined && ` · Deadline Action Turn ${chase.actionDeadline}`}
          </p>
          {chase.rides.length > 0 && (
            <ul aria-label="Chase Rides">
              {chase.rides.map((ride) => (
                <li key={ride.id}>
                  {ride.name}
                  {ride.status
                    ? ` · ${ride.status}`
                    : ride.armor === undefined
                      ? ""
                      : ` · ${ride.armor} Armor remaining`}
                  {active && director && !readOnly && !ride.status && (
                    <>
                      {chase.turn === "action" && !chase.heroes.some(({ rolled }) => rolled) && (
                        <label>
                          {ride.name} driver
                          <select
                            value={ride.driverId}
                            disabled={busy}
                            onChange={(event) =>
                              void send("change-driver", { rideId: ride.id, driverId: Number(event.target.value) })
                            }
                          >
                            {!chase.heroes.some(({ id }) => id === ride.driverId) && (
                              <option value={ride.driverId}>Driver unavailable</option>
                            )}
                            {chase.heroes
                              .filter(({ rideId }) => rideId === ride.id)
                              .map(({ id, name }) => (
                                <option key={id} value={id}>
                                  {name}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => void send("stop-ride", { rideId: ride.id })}
                      >
                        Stop {ride.name}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {chase.minimumRoll !== undefined && <p>Minimum Speed die · {chase.minimumRoll}</p>}
          {chase.minimumTarget !== undefined && <p>Minimum Speed · {chase.minimumTarget}</p>}
          {chase.note && <p>{chase.note}</p>}
          {rescue && (
            <div>
              <p role="status">Awaiting a Spotlight decision for {rescue.name}</p>
              {!readOnly && rescue.spotlight !== undefined && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void send("save-ride", { rideId: rescue.rideId, expectedSpotlight: rescue.spotlight })}
                >
                  Save {rescue.name} with Spotlight
                </button>
              )}
              {!readOnly && director && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void send("confirm-ride-loss", { rideId: rescue.rideId })}
                >
                  Confirm destruction of {rescue.name}
                </button>
              )}
            </div>
          )}
          {active && chase.special && (
            <p role="status">
              {chase.special.label} ·{" "}
              {chase.special.driverChoice ? "Waiting for the driver’s choice" : "Waiting for Special Action Reactions"}
            </p>
          )}
          {active && (
            <ul aria-label="Chase Heroes">
              {chase.heroes.map((hero) => (
                <li key={hero.id}>
                  {hero.name}
                  {hero.rideId && ` · ${chase.rides.find(({ id }) => id === hero.rideId)?.name ?? "Ride"}`}
                  {hero.driver && " · Driver"} ·{" "}
                  {hero.skipsAction ? "Skips this Action Turn" : hero.rolled ? "Roll kept" : "Ready"}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {director && !readOnly && setup && setup.heroes.length > 0 && (
        <>
          <button
            type="button"
            className="secondary-button"
            aria-expanded={showSetup}
            onClick={() => setShowSetup(!showSetup)}
          >
            {showSetup
              ? "Close chase setup"
              : chases.some(({ result }) => !result)
                ? "Set up parallel chase"
                : "Set up chase"}
          </button>
          {showSetup && (
            <div className="character-sheet-fields">
              <label>
                Chase name <input value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
              </label>
              <label>
                Need target{" "}
                <input
                  type="number"
                  min={6}
                  max={18}
                  value={need}
                  onChange={(event) => setNeed(Number(event.target.value))}
                />
              </label>
              <label>
                <input type="checkbox" checked={showNeed} onChange={(event) => setShowNeed(event.target.checked)} />{" "}
                Reveal Need target
              </label>
              {setup.rides.length > 0 && (
                <label>
                  <input
                    type="checkbox"
                    checked={useRides}
                    onChange={(event) => {
                      setUseRides(event.target.checked);
                      if (!event.target.checked) setSpeedModifier(0);
                    }}
                  />{" "}
                  Use Rides
                </label>
              )}
              <fieldset>
                <legend>Participating Heroes</legend>
                {setup.heroes.map(({ id, name }) => (
                  <div key={id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={heroes.includes(id)}
                        onChange={(event) =>
                          setSelected(event.target.checked ? [...heroes, id] : heroes.filter((hero) => hero !== id))
                        }
                      />
                      {name}
                    </label>
                    {useRides && heroes.includes(id) && (
                      <label>
                        {name}’s Ride
                        <select
                          value={rideAssignments[id] ?? ""}
                          onChange={(event) =>
                            setRideAssignments({ ...rideAssignments, [id]: Number(event.target.value) })
                          }
                        >
                          <option value="">Choose a Ride</option>
                          {setup.rides.map(({ id, name, speed }) => (
                            <option key={id} value={id}>
                              {name} · Speed {speed}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                ))}
              </fieldset>
              {crews.map((crew) => (
                <label key={crew.rideId}>
                  {crew.name} driver
                  <select
                    value={crew.heroes.includes(crew.driverId) ? crew.driverId : ""}
                    onChange={(event) => setDrivers({ ...drivers, [crew.rideId]: Number(event.target.value) })}
                  >
                    <option value="">Choose the driver</option>
                    {setup.heroes
                      .filter(({ id }) => crew.heroes.includes(id))
                      .map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <label>
                Starting Speed modifier{" "}
                <input
                  type="number"
                  min={useRides ? -3 : 0}
                  max={1}
                  value={speedModifier}
                  onChange={(event) => setSpeedModifier(Number(event.target.value))}
                />
              </label>
              {validCrews && (
                <p>
                  Starting Speed ·{" "}
                  {chaseStartingSpeed(
                    crews.map(({ speed }) => speed),
                    speedModifier
                  )}
                </p>
              )}
              <fieldset>
                <legend>Hot Boxes</legend>
                {[3, 6, 9].map((box) => (
                  <label key={box}>
                    <input
                      type="checkbox"
                      checked={hotBoxes.includes(box)}
                      onChange={(event) =>
                        setHotBoxes(
                          event.target.checked ? [...hotBoxes, box] : hotBoxes.filter((value) => value !== box)
                        )
                      }
                    />
                    Need box {box}
                  </label>
                ))}
              </fieldset>
              <label>
                <input
                  type="checkbox"
                  checked={eraseAtZero}
                  onChange={(event) => setEraseAtZero(event.target.checked)}
                />
                Erase a Need box when Speed would fall below 0
              </label>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !name.trim() || !heroes.length || !validCrews || need < 6 || need > 18}
                onClick={() =>
                  void send("start", {
                    name,
                    need,
                    revealNeed: showNeed,
                    heroes,
                    speedModifier,
                    hotBoxes,
                    eraseAtZero,
                    rides: crews.map(({ rideId, driverId, heroes }) => ({ rideId, driverId, heroes }))
                  })
                }
              >
                Begin chase
              </button>
            </div>
          )}
        </>
      )}
      {active && !readOnly && chase.yourHeroId && (
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void send("leave")}>
          Leave chase
        </button>
      )}
      {active && !readOnly && yourChoice && (
        <div className="encounter-header-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void send("driver-choice", { choice: "brake" })}
          >
            Brake to Speed 1
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void send("driver-choice", { choice: "continue" })}
          >
            Continue and lose Armor
          </button>
        </div>
      )}
      {active && !readOnly && driverFeats && (driverFeats.carJump || driverFeats.crazyStunt) && (
        <fieldset>
          <legend>Driver Feats</legend>
          {driverFeats.carJump && (
            <>
              {!driverFeats.barrier && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || driverFeats.adrenaline < 1}
                  onClick={() => void send("car-jump", { goal: "speed", expectedAdrenaline: driverFeats.adrenaline })}
                >
                  Car Jump for +2 Speed · 1 Adrenaline
                </button>
              )}
              <button
                type="button"
                className="secondary-button"
                disabled={busy || driverFeats.adrenaline < 1}
                onClick={() => void send("car-jump", { goal: "barrier", expectedAdrenaline: driverFeats.adrenaline })}
              >
                Car Jump over a barrier · 1 Adrenaline
              </button>
              <p>Car Jump costs 1 Armor on landing.</p>
            </>
          )}
          {driverFeats.crazyStunt && (
            <button
              type="button"
              className="secondary-button"
              disabled={busy || driverFeats.adrenaline < 1}
              onClick={() => void send("crazy-stunt", { expectedAdrenaline: driverFeats.adrenaline })}
            >
              Destroy Ride for Crazy Stunt · 1 Adrenaline
            </button>
          )}
        </fieldset>
      )}
      {active && director && !readOnly && (
        <div className="character-sheet-fields">
          {chase.turn === "action" && (
            <label>
              Next Reaction difficulty
              <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as CoreDifficulty)}>
                {CORE_DIFFICULTIES.map((value) => (
                  <option key={value} value={value}>
                    {coreDifficultyLabel(value)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || Boolean(chase.special)}
            onClick={() =>
              void send("advance", { reactionDifficulty: chase.turn === "action" ? difficulty : undefined })
            }
          >
            End {chase.turn === "action" ? "Action" : "Reaction"} Turn
          </button>
          {chase.turn === "action" &&
            !chase.heroes.some(({ rolled }) => rolled) &&
            chase.need !== undefined &&
            chase.speed > chase.need - chase.filled && (
              <button
                type="button"
                className="secondary-button"
                disabled={busy || Boolean(chase.special)}
                onClick={() => void send("shortcut")}
              >
                End chase as a win
              </button>
            )}
          {chase.countdown === undefined && (
            <>
              <label>
                Countdown turns{" "}
                <select value={countdown} onChange={(event) => setCountdown(Number(event.target.value))}>
                  {[2, 3, 4].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void send("countdown", { turns: countdown })}
              >
                Start countdown
              </button>
            </>
          )}
          {!chase.minimumSpeed && (chase.actionTurn > 3 || (chase.actionTurn === 3 && nextTurn === "Action")) && (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void send("minimum-speed")}
            >
              Enable Minimum Speed
            </button>
          )}
          {chase.director && (
            <div>
              <p>Director Adrenaline · {chase.director.adrenaline}</p>
              {chase.special && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void send("resolve-special-manually")}
                >
                  Resolve Special Action at the table
                </button>
              )}
              {chase.director.adrenaline > 0 && (
                <>
                  <label>
                    Special Action{" "}
                    <select
                      value={specialAction}
                      onChange={(event) => {
                        setSpecialAction(event.target.value as CoreChaseSpecial | "custom");
                        setSpecialRide(undefined);
                        setRepairHero(undefined);
                      }}
                    >
                      {CORE_CHASE_SPECIAL_IDS.map((id) => (
                        <option key={id} value={id}>
                          {CORE_CHASE_SPECIALS[id].label} · {CORE_CHASE_SPECIALS[id].cost} Adrenaline
                        </option>
                      ))}
                      <option value="custom">Custom action</option>
                    </select>
                  </label>
                  {showTarget && (
                    <label>
                      Affected Ride{" "}
                      <select
                        value={chosenRide?.id ?? ""}
                        onChange={(event) => {
                          setSpecialRide(Number(event.target.value) || undefined);
                          setRepairHero(undefined);
                        }}
                      >
                        <option value="">{aimAtRide ? "Choose a Ride" : "All Heroes"}</option>
                        {movingRides.map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {special?.target === "repair" && (
                    <label>
                      Hero making the repair roll
                      <select
                        value={repairHero ?? ""}
                        onChange={(event) => setRepairHero(Number(event.target.value) || undefined)}
                      >
                        <option value="">Choose a Hero</option>
                        {repairOptions.map(({ id, name }) => (
                          <option key={id} value={id}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {specialAction === "custom" ? (
                    <>
                      <label>
                        Custom action name{" "}
                        <input value={action} maxLength={100} onChange={(event) => setAction(event.target.value)} />
                      </label>
                      <label>
                        Adrenaline cost{" "}
                        <select value={cost} onChange={(event) => setCost(Number(event.target.value))}>
                          {[1, 2, 3].map((value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={busy || !action.trim() || cost > chase.director.adrenaline}
                        onClick={() => void send("spend", { cost, label: action })}
                      >
                        Spend chase Adrenaline
                      </button>
                    </>
                  ) : (
                    special && (
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={
                          busy ||
                          special.cost > chase.director.adrenaline ||
                          Boolean(aimAtRide && (chase.special || !chosenRide)) ||
                          (special.target === "repair" && !repairOptions.some(({ id }) => id === repairHero))
                        }
                        onClick={() =>
                          void send("special", { action: specialAction, rideId: chosenRide?.id, heroId: repairHero })
                        }
                      >
                        Use Special Action
                      </button>
                    )
                  )}
                </>
              )}
            </div>
          )}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void send("withdraw")}>
            End as a loss
          </button>
        </div>
      )}
    </fieldset>
  );
}
