import { useId, useMemo } from "react";
import { Minus, Plus } from "lucide-react";
import {
  DICE_SHAPES,
  diceGeometry,
  faceNormal,
  vCross,
  vDot,
  vUnit,
  type CustomDie,
  type DiceGeometry,
  type DiceVector
} from "@devils-toys/shared";

const view = vUnit([0.72, -1, 0.64]);
const right = vUnit(vCross([0, 0, 1], view));
const up = vCross(view, right);
const light: DiceVector = vUnit([-0.3, -0.4, 1]);
const pairs: Record<number, number | undefined> = { 44: 4, 66: 6, 100: 10 };

function iconFaces(geometry: DiceGeometry) {
  const points = geometry.vertices.map((vertex) => [vDot(vertex, right), -vDot(vertex, up)]);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  const width = Math.max(...xs) - left,
    height = Math.max(...ys) - top;
  const scale = 26 / Math.max(width, height);
  const projected = points.map(
    ([x, y]) =>
      `${(16 + (x - left - width / 2) * scale).toFixed(2)},${(16 + (y - top - height / 2) * scale).toFixed(2)}`
  );
  return geometry.faces.flatMap((face, index) => {
    const normal = faceNormal(geometry, face);
    if (vDot(normal, view) <= 0) return [];
    const tint = Math.round(62 + 30 * vDot(normal, light));
    return (
      <polygon
        key={index}
        points={face.map((i) => projected[i]).join(" ")}
        fill={`color-mix(in srgb, currentColor ${tint}%, var(--surface))`}
      />
    );
  });
}

function DieFaces({ id, sides, custom }: { id?: string; sides?: number; custom?: CustomDie }) {
  const shape = custom?.shape ?? DICE_SHAPES.find((size) => size === sides) ?? 6;
  const faces = useMemo(() => iconFaces(custom?.geometry ?? diceGeometry(shape)), [custom?.geometry, shape]);
  return (
    <g id={id} stroke="currentColor" strokeWidth="0.85" strokeLinejoin="round">
      {faces}
    </g>
  );
}

export function DieIcon({ sides }: { sides: number }) {
  return (
    <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
      <DieFaces sides={sides} />
    </svg>
  );
}

export function DiceCountRow({
  count,
  sides,
  custom,
  onChange
}: {
  count: number;
  sides?: number;
  custom?: CustomDie;
  onChange: (count: number) => void;
}) {
  const symbol = useId();
  const pair = custom || !sides ? undefined : pairs[sides];
  const die = custom?.name ?? `d${sides}`;
  const available = Boolean(custom || sides);
  return (
    <div className="dice-count-row">
      <svg width="0" height="0" aria-hidden="true" className="dice-count-symbol">
        <defs>
          <DieFaces id={symbol} sides={pair ?? sides} custom={custom} />
        </defs>
      </svg>
      {available && (
        <span className="dice-count-icons" role="img" aria-label={`${count} × ${die}`} title={`${count} × ${die}`}>
          {Array.from({ length: count }, (_, index) => (
            <svg key={index} viewBox="0 0 32 32" aria-hidden="true">
              {pair && <use href={`#${symbol}`} transform="translate(8 0) scale(.76)" />}
              <use href={`#${symbol}`} transform={pair ? "translate(0 8) scale(.76)" : undefined} />
            </svg>
          ))}
        </span>
      )}
      <DiceStepButtons
        value={count}
        min={1}
        max={20}
        disabled={!available}
        onChange={onChange}
        increaseLabel="Add one die"
        decreaseLabel="Remove one die"
      />
    </div>
  );
}

export function DiceStepButtons({
  value,
  min,
  max,
  disabled = false,
  onChange,
  increaseLabel,
  decreaseLabel
}: {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  increaseLabel: string;
  decreaseLabel: string;
}) {
  return (
    <span className="dice-count-actions">
      <button
        type="button"
        aria-label={increaseLabel}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={16} />
      </button>
      <button
        type="button"
        aria-label={decreaseLabel}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={16} />
      </button>
    </span>
  );
}
