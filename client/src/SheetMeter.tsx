import { meterStyle } from "./theme-state";
import { useDialogEscape } from "./useDialogEscape";
import type { CharacterFieldDefinition } from "@devils-toys/shared";
import { playMeterSpin } from "./meter-spin";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Clapperboard, Skull, Zap } from "lucide-react";
import { fieldDisplayValue, meterCapacity } from "./sheet-field-values";

/** One continuous silhouette keeps the empty currency mark free of crossing strokes. */
function DollarMark() {
  return (
    <svg viewBox="0 0 24 32" aria-hidden="true">
      <path d="M10 2H14V5C18 5 21 7 21 11H16C16 9 14 9 12 9C9 9 8 10 8 11C8 13 10 13 13 14C18 15 21 17 21 21C21 25 18 27 14 27V30H10V27C5 27 2 24 2 20H7C7 22 9 23 12 23C15 23 16 22 16 21C16 19 13 19 10 18C5 17 3 15 3 11C3 7 6 5 10 5Z" />
    </svg>
  );
}

/** Paper marks with optional direct editing and system-declared reminders. */
export function SheetMeter({
  field,
  id,
  value,
  capacityValue,
  showReminders = true,
  editing,
  canEdit,
  onChange,
  soundUrl,
  cylinderControls,
  onCheck,
  spinProgress,
  highlightChamber
}: {
  soundUrl?: string;
  onCheck?: () => Promise<void>;
  spinProgress?: number;
  highlightChamber?: number;
  cylinderControls?: ReactNode;
  field: CharacterFieldDefinition;
  id: string;
  value: unknown;
  capacityValue?: unknown;
  showReminders?: boolean;
  editing: boolean;
  canEdit: boolean;
  onChange: (value: number | string) => void;
}) {
  const bulletEscapeRef = useDialogEscape(() => closeBulletConfirmation());
  const meter = field.meter!;
  const capacity = meterCapacity(meter.max, capacityValue);
  const displayedValue = fieldDisplayValue(field, value);
  const setsBulletCount = field.key === "lethalBullets";
  const [confirming, setConfirming] = useState(false);
  const [bulletTarget, setBulletTarget] = useState<number>();
  const [checking, setChecking] = useState(false);
  const checkEscapeRef = useDialogEscape(() => {
    if (!checking) setConfirming(false);
  });
  const checkPending = useRef(false);
  const captionPathId = useId();
  const numeric = typeof displayedValue === "number" ? displayedValue : Number(displayedValue);
  const [spinFrom, setSpinFrom] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const rotor = useRef<SVGGElement>(null);
  const selectedChamber = useRef<SVGGElement | null>(null);
  const cancelSpin = useRef<(() => void) | null>(null);
  const latestChange = useRef(onChange);
  latestChange.current = onChange;
  useEffect(() => {
    setSpinFrom(null);
    setBulletTarget(undefined);
    if (rotor.current) rotor.current.style.transform = "";
    return () => {
      cancelSpin.current?.();
      cancelSpin.current = null;
    };
  }, [numeric, canEdit, soundUrl]);
  useEffect(() => {
    if (spinProgress !== undefined && rotor.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      rotor.current.style.transform = `rotate(${1080 * (1 - (1 - spinProgress) ** 2)}deg)`;
  }, [spinProgress]);
  const startSpin = (target: number) => {
    if (cancelSpin.current || target === numeric) return;
    setSpinFrom(numeric);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cancelSpin.current = playMeterSpin(
      soundUrl ? audio.current : null,
      (fraction) => {
        if (rotor.current && !reduced) rotor.current.style.transform = `rotate(${1080 * (1 - (1 - fraction) ** 2)}deg)`;
      },
      () => {
        cancelSpin.current = null;
        setSpinFrom(null);
        if (rotor.current) rotor.current.style.transform = "";
        latestChange.current(target);
      }
    );
  };
  const chooseChamber = (count: number, chamber: SVGGElement) => {
    if (setsBulletCount) {
      selectedChamber.current = chamber;
      setBulletTarget(count);
    } else startSpin(Math.min(meter.max, numeric + 1));
  };
  const closeBulletConfirmation = () => {
    setBulletTarget(undefined);
    selectedChamber.current?.focus();
  };
  const bulletLabel = (count: number) => `${count} ${count === 1 ? "bullet" : "bullets"}`;
  if (meter.presentation === "cylinder") {
    const maskId = `${captionPathId}-rim`;
    const canCheck = Boolean(
      onCheck && canEdit && spinFrom === null && !confirming && !checking && bulletTarget === undefined
    );
    return (
      <div {...meterStyle(displayedValue, meter.max)} className="sheet-meter-cylinder" aria-busy={spinFrom !== null}>
        {soundUrl && <audio ref={audio} src={soundUrl} preload="auto" />}
        {cylinderControls && <div className="cylinder-controls folio-section-tools">{cylinderControls}</div>}
        <svg
          className="sheet-meter-cylinder-art"
          viewBox="0 0 160 164"
          role={meter.clickable ? "group" : "img"}
          aria-label={`${field.label}: ${value ?? "not set"}`}
        >
          <defs>
            <path id={captionPathId} d="M10 86 A70 70 0 0 1 150 86" />
            <mask id={maskId}>
              <circle cx="80" cy="86" r="62" fill="white" />
              {Array.from({ length: meter.max }, (_, i) => {
                const angle = ((-90 + ((i + 0.5) * 360) / meter.max) * Math.PI) / 180;
                return (
                  <circle key={i} cx={80 + 65 * Math.cos(angle)} cy={86 + 65 * Math.sin(angle)} r="10" fill="black" />
                );
              })}
            </mask>
          </defs>
          <text className="cylinder-caption">
            <textPath href={`#${captionPathId}`} startOffset="50%" textAnchor="middle">
              {meter.caption?.toUpperCase()}
            </textPath>
          </text>
          <g className={`cylinder-rotor${spinFrom !== null ? " is-spinning" : ""}`} ref={rotor}>
            <circle className="cylinder-body" cx="80" cy="86" r="62" mask={`url(#${maskId})`} />
            {Array.from({ length: meter.max }, (_, i) => {
              const angle = ((-90 + (i * 360) / meter.max) * Math.PI) / 180;
              const x = 80 + 40 * Math.cos(angle);
              const y = 86 + 40 * Math.sin(angle);
              const count = i + 1;
              const canChoose = Boolean(
                meter.clickable &&
                canEdit &&
                !confirming &&
                !checking &&
                bulletTarget === undefined &&
                (setsBulletCount || numeric < count) &&
                spinFrom === null
              );
              return (
                <g
                  key={i}
                  className="cylinder-chamber"
                  data-filled={numeric >= i + 1}
                  data-result={highlightChamber === i + 1 || undefined}
                  role={meter.clickable ? "button" : undefined}
                  tabIndex={canChoose ? 0 : -1}
                  aria-label={`Chamber ${count}: ${setsBulletCount ? `set to ${bulletLabel(count)}` : numeric >= count ? "loaded" : "add one bullet"}`}
                  aria-disabled={!canChoose}
                  onClick={(event) => {
                    if (canChoose) chooseChamber(count, event.currentTarget);
                  }}
                  onKeyDown={(event) => {
                    if (canChoose && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      chooseChamber(count, event.currentTarget);
                    }
                  }}
                >
                  <circle cx={x} cy={y} r="15" />
                  <text x={x} y={y} textAnchor="middle" dominantBaseline="central">
                    {i + 1}
                  </text>
                </g>
              );
            })}
            <g
              role={onCheck ? "button" : undefined}
              className="cylinder-check"
              aria-label={onCheck ? `Roll ${meter.check?.label} check` : undefined}
              aria-disabled={onCheck ? !canCheck : undefined}
              tabIndex={canCheck ? 0 : -1}
              onClick={() => {
                if (canCheck) setConfirming(true);
              }}
              onKeyDown={(event) => {
                if (canCheck && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  setConfirming(true);
                }
              }}
            >
              <circle className="cylinder-hub" cx="80" cy="86" r="16" />
              <Skull className="cylinder-skull" x="69" y="75" width="22" height="22" />
            </g>
          </g>
        </svg>
        {bulletTarget !== undefined && (
          <div ref={bulletEscapeRef} className="meter-check-confirm" role="alertdialog" aria-label="Set Lethal Bullets">
            <p>Set Lethal Bullets to {bulletLabel(bulletTarget)}?</p>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                closeBulletConfirmation();
                startSpin(bulletTarget);
              }}
            >
              Set to {bulletLabel(bulletTarget)}
            </button>
            <button type="button" autoFocus onClick={closeBulletConfirmation}>
              Cancel
            </button>
          </div>
        )}
        {confirming && onCheck && (
          <div
            ref={checkEscapeRef}
            className="meter-check-confirm"
            role="alertdialog"
            aria-label={`Confirm ${meter.check?.label}`}
          >
            <p>Are you sure you want to roll a {meter.check?.label.toLowerCase()} check?</p>
            <button
              type="button"
              disabled={checking || !canEdit}
              onClick={async () => {
                if (checkPending.current) return;
                checkPending.current = true;
                setChecking(true);
                try {
                  await onCheck();
                } finally {
                  checkPending.current = false;
                  setChecking(false);
                  setConfirming(false);
                }
              }}
            >
              {checking ? "Rolling…" : `Roll ${meter.check?.label}`}
            </button>
            <button type="button" disabled={checking} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        )}
        {editing && (
          <input
            id={id}
            aria-label={field.label}
            type="number"
            min={0}
            max={meter.max}
            disabled={spinFrom !== null}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
          />
        )}
      </div>
    );
  }
  return (
    <div
      {...meterStyle(displayedValue, meter.max)}
      className={`sheet-meter sheet-meter-${meter.shape}${meter.presentation ? ` sheet-meter-${meter.presentation}` : ""}`}
    >
      {meter.presentation === "badge" && (
        <div className="sheet-meter-emblem" aria-hidden="true">
          <Clapperboard />
          {meter.caption && (
            <svg className="sheet-meter-emblem-caption" viewBox="0 0 112 112">
              <defs>
                <path id={captionPathId} d="M 3 56 A 53 53 0 0 0 109 56" />
              </defs>
              <text>
                <textPath href={`#${captionPathId}`} startOffset="50%" textAnchor="middle">
                  {meter.caption.toUpperCase()}
                </textPath>
              </text>
            </svg>
          )}
        </div>
      )}
      {meter.presentation === "strip" && meter.caption && (
        <strong className="sheet-meter-caption">{meter.caption}</strong>
      )}
      <div
        className="sheet-meter-marks"
        role={meter.clickable ? "group" : "img"}
        aria-label={`${field.label}: ${displayedValue ?? "not set"}${capacity.configured ? `; ${capacity.available} of ${meter.max} boxes available` : ""}`}
        title={`${field.label}: ${displayedValue ?? "not set"}`}
      >
        {Array.from({ length: meter.max }, (_, i) => {
          const amount = i + 1;
          const unavailable = amount > capacity.available;
          const marker = unavailable
            ? undefined
            : meter.markers
                ?.filter((entry) => entry.at === amount)
                .map((entry) => entry.label)
                .join(" / ");
          if (meter.clickable)
            return (
              <button
                key={amount}
                type="button"
                disabled={!canEdit || unavailable}
                className={`sheet-meter-mark clickable${marker ? " has-marker" : ""}`}
                data-filled={!unavailable && numeric >= amount}
                data-unavailable={unavailable || undefined}
                aria-pressed={!unavailable && numeric >= amount}
                aria-label={`${field.label}: ${amount}${unavailable ? " (unavailable)" : marker ? ` (${marker})` : ""}`}
                title={
                  unavailable ? "Box unavailable" : `Set ${field.label} to ${amount}${marker ? ` · ${marker}` : ""}`
                }
                onClick={() => onChange(numeric === amount ? amount - 1 : amount)}
              >
                <span className="sheet-meter-symbol" aria-hidden="true">
                  {meter.shape === "bolt" && <Zap />}
                  {meter.shape === "dollar" && <DollarMark />}
                </span>
                {marker && <small aria-hidden="true">{marker}</small>}
              </button>
            );
          return (
            <span
              key={amount}
              className={marker ? "sheet-meter-mark has-marker" : "sheet-meter-mark"}
              data-filled={!unavailable && numeric >= amount}
              data-unavailable={unavailable || undefined}
              aria-hidden="true"
            >
              <span className="sheet-meter-symbol" aria-hidden="true">
                {meter.shape === "bolt" && <Zap />}
                {meter.shape === "dollar" && <DollarMark />}
              </span>
              {marker && <small aria-hidden="true">{marker}</small>}
            </span>
          );
        })}
      </div>
      {capacity.configured && (
        <small className="sheet-meter-capacity">
          {capacity.available} of {meter.max} boxes available. Adjust capacity manually.
        </small>
      )}
      {capacity.invalid && (
        <small className="sheet-meter-capacity" role="status">
          Enter a whole capacity from 0 to {meter.max}. The full track is shown until corrected; saved values are
          unchanged.
        </small>
      )}
      {capacity.configured && numeric > capacity.available && (
        <small className="sheet-meter-capacity" role="status">
          Recorded loss is {numeric}, above the available {capacity.available} boxes. Review manually; the saved loss is
          unchanged.
        </small>
      )}
      {meter.hint && <small className="sheet-meter-hint">{meter.hint}</small>}
      {showReminders && meter.markers?.some((marker) => marker.reminder && marker.at <= capacity.available) && (
        <div className="sheet-meter-reminders">
          {meter.markers
            .filter((marker) => marker.reminder && marker.at <= capacity.available)
            .map((marker, index) => (
              <div key={`${marker.at}:${index}`}>
                <strong>{marker.label}:</strong> {marker.reminder}
              </div>
            ))}
        </div>
      )}
      {editing && !meter.clickable && (
        <input
          id={id}
          aria-label={field.label}
          type="number"
          value={String(displayedValue ?? "")}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      )}
    </div>
  );
}
