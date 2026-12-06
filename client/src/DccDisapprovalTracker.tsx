export function DccDisapprovalTracker({
  id,
  value,
  onChange
}: {
  id: string;
  value: unknown;
  onChange?: (range: string) => void;
}) {
  const raw = String(value ?? "").trim() || "1";
  const match = /^(?:1\s*[-–—]\s*)?(\d+)$/.exec(raw);
  const upper = match ? Number(match[1]) : NaN;
  const valid = upper >= 1 && upper <= 20;
  const format = (n: number) => (n === 1 ? "1" : `1–${n}`);
  return (
    <div className="dcc-disapproval">
      <output id={id} aria-live="polite">
        {valid ? format(upper) : raw}
      </output>
      {onChange && (
        <div role="group" aria-label="Adjust disapproval range">
          <button
            type="button"
            className="secondary-button"
            disabled={!valid || upper >= 20}
            onClick={() => onChange(format(upper + 1))}
          >
            Failed check +1
          </button>
          <button
            type="button"
            className="secondary-button"
            aria-label="Reduce disapproval by one"
            disabled={!valid || upper <= 1}
            onClick={() => onChange(format(upper - 1))}
          >
            −1
          </button>
          <button type="button" className="secondary-button" disabled={upper === 1} onClick={() => onChange("1")}>
            Reset to 1
          </button>
        </div>
      )}
    </div>
  );
}
