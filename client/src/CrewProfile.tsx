import { useLayoutEffect, useRef } from "react";
import {
  Bomb,
  CloudMoon,
  Dice1,
  Dice2,
  Dice3,
  Dice4,
  Dice5,
  Dice6,
  Feather,
  Flame,
  Heart,
  HeartHandshake,
  Sparkles,
  Swords,
  UserRound,
  X,
  Zap
} from "lucide-react";
import "./CrewProfile.css";

// Match art by packet title. Reordering a chapter must not change anybody's portrait.
const portraits = [
  "The Fixer",
  "The Driver",
  "The Muscle",
  "The Inside Man",
  "The Hacker",
  "The Leader",
  "The Grifter",
  "The New Kid"
];

const emblems = new Map([
  ["Charismatic", Sparkles],
  ["Sexy", Flame],
  ["Hot-Shot", Zap],
  ["Dexterous", Feather],
  ["Dangerous", Bomb],
  ["Brooding", CloudMoon],
  ["Bumbling", HeartHandshake]
]);

export function CrewPortrait({ role }: { role: string }) {
  const index = portraits.indexOf(role);
  return (
    <span
      className="crew-art"
      data-print={index}
      aria-hidden="true"
      style={{ backgroundPosition: ((index % 4) * 100) / 3 + "% " + (index < 4 ? 0 : 100) + "%" }}
    >
      {index < 0 ? <UserRound /> : <span />}
    </span>
  );
}

export function CrewEmblem({ style }: { style: string }) {
  const Icon = emblems.get(style) ?? Sparkles;
  return (
    <span className="crew-emblem" aria-hidden="true" data-print={Array.from(emblems.keys()).indexOf(style)}>
      <Icon />
    </span>
  );
}

const faces = [Dice1, Dice2, Dice3, Dice4, Dice5, Dice6];

const approaches = [
  { id: "emotions", name: "E•MO•TIONS", icon: Heart, hint: "Intuition, passion & persuasion", aim: "above" },
  { id: "swords", name: "Swords", icon: Swords, hint: "Logic, precision & tech", aim: "below" }
] as const;
export type CrewApproach = (typeof approaches)[number]["id"];

export function CrewRollDialog({
  target,
  onCancel,
  onRoll,
  onOtherDice
}: {
  target: number;
  onCancel: () => void;
  onRoll: (approach: CrewApproach) => void;
  onOtherDice?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="crew-entry crew-roll-dialog" aria-labelledby="crew-roll-heading" onCancel={onCancel}>
      <button type="button" className="crew-later" aria-label="Cancel roll" onClick={onCancel}>
        <X size={18} />
      </button>
      <h2 id="crew-roll-heading">What’s your approach?</h2>
      <p>Choose one to roll 1d6 in chat.</p>
      <div className="crew-roll-options">
        {approaches.map(({ id, name, icon: Icon, hint, aim }) => (
          <button key={id} type="button" onClick={() => onRoll(id)}>
            <Icon aria-hidden="true" />
            <strong>{name}</strong>
            <span>{hint}</span>
            <b>
              Roll {aim} {target}
            </b>
          </button>
        ))}
      </div>
      <p>
        <Sparkles size={18} aria-hidden="true" /> Roll a {target} for <strong>Cut to the Feeling!</strong>
      </p>
      {onOtherDice && (
        <button type="button" className="crew-existing" onClick={onOtherDice}>
          Other dice
        </button>
      )}
    </dialog>
  );
}

export function CrewPersonality({
  id,
  value,
  onChange,
  compact = false
}: {
  id: string;
  value: string;
  onChange?: (value: string) => void;
  compact?: boolean;
}) {
  const number = Number(value);
  const chosen = number >= 2 && number <= 5;
  return (
    <div className="crew-scale" data-compact={compact || undefined}>
      <div className="crew-poles">
        {approaches.map(({ id, name, icon: Icon, hint }) => (
          <div key={id}>
            <Icon aria-hidden="true" />
            <strong>{name}</strong>
            <span>{hint}</span>
          </div>
        ))}
      </div>
      <div className="crew-track">
        <input
          id={id}
          type="range"
          min="2"
          max="5"
          step="1"
          aria-label="Personality number"
          aria-valuetext={chosen ? value : "Choose a number"}
          value={chosen ? value : 3}
          className={chosen ? undefined : "crew-unset"}
          disabled={!onChange}
          onClick={chosen ? undefined : (event) => onChange?.(event.currentTarget.value)}
          onChange={(event) => onChange?.(event.target.value)}
        />
        <div className="crew-ticks">
          {[2, 3, 4, 5].map((tick) => (
            <button
              key={tick}
              type="button"
              aria-label={"Choose " + tick}
              aria-pressed={number === tick}
              disabled={!onChange}
              onClick={() => onChange?.(String(tick))}
            >
              {tick}
            </button>
          ))}
        </div>
      </div>
      {chosen ? (
        <div className="crew-results" aria-live="polite">
          <div>
            <strong>
              <Swords /> Swords
            </strong>
            <span>Roll below {number}</span>
          </div>
          <div className="crew-faces" aria-label="Results on a d6">
            {faces.map((Die, index) => {
              const face = index + 1;
              const result = face < number ? "Swords" : face > number ? "E•MO•TIONS" : "Cut to the Feeling";
              return (
                <span key={face} data-result={result} title={face + " · " + result}>
                  <Die aria-hidden="true" />
                  <span className="sr-only">
                    {face} · {result}
                  </span>
                </span>
              );
            })}
          </div>
          <div>
            <strong>
              E•MO•TIONS <Heart />
            </strong>
            <span>Roll above {number}</span>
          </div>
          <p>
            <Sparkles aria-hidden="true" />
            <span>
              <b>{number} · Cut to the Feeling</b> — Ask the GM a question, change your action if you like, and succeed.
            </span>
          </p>
        </div>
      ) : (
        <p className="crew-choose-number">Choose one number for both approaches.</p>
      )}
    </div>
  );
}
