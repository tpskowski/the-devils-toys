import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  CORE_COVER_LABELS,
  CORE_COVER_LEVELS,
  coreCoverMoveCost,
  type CoreCoverLevel,
  type CoreCoverOptions
} from "@devils-toys/shared";

export interface CoverMove {
  level: CoreCoverLevel;
  recipients: number[];
}

export function CoreCoverChooser({
  cover,
  heroId,
  budget,
  selectedMove,
  busy,
  onMove
}: {
  cover: CoreCoverOptions;
  heroId: number;
  budget?: number;
  selectedMove?: CoverMove;
  busy: boolean;
  onMove: (move?: CoverMove) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const optionsId = useId();
  const [recipient, setRecipient] = useState(heroId);
  const [level, setLevel] = useState<CoreCoverLevel>();
  const [together, setTogether] = useState(false);
  const people = [{ id: heroId, name: "Your Hero", level: cover.level }, ...cover.allies];
  const person = people.find(({ id }) => id === recipient) ?? people[0];
  const canPair = budget !== undefined && budget >= 9 && person.id !== heroId;
  function choices(who: typeof person, paired: boolean) {
    return CORE_COVER_LEVELS.filter((destination) => {
      if (destination === who.level || (who.level === "total" && destination === "partial")) return false;
      if (destination === "none" && who.id !== heroId) return false;
      if (paired && (destination === cover.level || (cover.level === "total" && destination === "partial")))
        return false;
      return budget === undefined
        ? destination === "total"
          ? cover.fullAvailable
          : cover.quickAvailable
        : coreCoverMoveCost(destination, paired ? 2 : 1) <= budget;
    });
  }
  const paired = canPair && together;
  const available = choices(person, paired);
  const destination = budget === undefined ? level : selectedMove?.level;
  const move =
    destination && available.includes(destination)
      ? { level: destination, recipients: paired ? [heroId, person.id] : [person.id] }
      : undefined;
  return (
    <div className="core-cover">
      <button
        type="button"
        className="secondary-button core-cover-toggle"
        aria-expanded={expanded}
        aria-controls={optionsId}
        onClick={() => setExpanded(!expanded)}
      >
        Move to cover
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {budget !== undefined && move && !expanded && (
        <p className="system-dice-note">
          On keep · {person.name} · {CORE_COVER_LABELS[move.level]}
        </p>
      )}
      <fieldset id={optionsId} hidden={!expanded}>
        <legend>{budget === undefined ? CORE_COVER_LABELS[cover.level] : "Spend extra successes on cover"}</legend>
        <div className="core-cover-reminders">
          <p>
            <strong>Partial Cover</strong> gives +1 die on Reaction Rolls and −1 die on Action Rolls.
          </p>
          <p>
            <strong>Total Cover</strong> passes Reaction Rolls automatically and gives −3 dice on Action Rolls.
          </p>
        </div>
        <label>
          Hero to move
          <select
            value={person.id}
            disabled={busy}
            onChange={(event) => {
              setRecipient(Number(event.target.value));
              setLevel(undefined);
              setTogether(false);
              if (budget !== undefined) onMove();
            }}
          >
            {people.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {canPair && (
          <label className="check-row">
            <input
              type="checkbox"
              checked={paired}
              disabled={busy}
              onChange={(event) => {
                setTogether(event.target.checked);
                setLevel(undefined);
                onMove();
              }}
            />{" "}
            Move together (extra Extreme)
          </label>
        )}
        <label>
          Cover position
          <select
            value={move?.level ?? ""}
            disabled={busy}
            onChange={(event) => {
              const destination = available.find((option) => option === event.target.value);
              if (budget === undefined) setLevel(destination);
              else
                onMove(
                  destination
                    ? { level: destination, recipients: paired ? [heroId, person.id] : [person.id] }
                    : undefined
                );
            }}
          >
            <option value="">Choose cover</option>
            {available.map((destination) => (
              <option key={destination} value={destination}>
                {CORE_COVER_LABELS[destination]}
                {paired
                  ? ""
                  : destination === "total"
                    ? budget === undefined
                      ? " · Full Turn"
                      : " · Extra Critical"
                    : budget === undefined
                      ? " · Quick Action"
                      : " · Extra Basic"}
              </option>
            ))}
          </select>
        </label>
        {budget === undefined && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !move}
            onClick={() => {
              if (move) onMove(move);
              setLevel(undefined);
            }}
          >
            Apply cover move
          </button>
        )}
        {budget !== undefined && available.length === 0 && (
          <p className="system-dice-note">No cover change available for this Hero with the extra successes left.</p>
        )}
      </fieldset>
    </div>
  );
}
