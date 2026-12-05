import { useEffect, useId, useRef, type ReactNode } from "react";
import "./DccFunnelAlignment.css";

interface Props<T extends string | number> {
  title: string;
  subtitle?: string;
  dismissLabel: string;
  onDismiss: () => void;
  headerAction?: ReactNode;
  options: { value: T; label: string; description: ReactNode; disabled?: boolean }[];
  selected?: T;
  onSelect: (value: T) => void;
  onConfirm: (value: T) => void;
  busy: boolean;
  children?: ReactNode;
}

export function DccChoiceDialog<T extends string | number>({
  title, subtitle, dismissLabel, onDismiss, headerAction, options, selected, onSelect, onConfirm, busy, children
}: Props<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const available = options.find((option) => option.value === selected && !option.disabled);

  return (
    <dialog className="dcc-funnel-alignment" ref={dialog} aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); if (!busy) onDismiss(); }}>
      <header>
        <div>
          <h2 id={id} tabIndex={-1} autoFocus>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <div className="dcc-choice-actions">
          {headerAction}
          <button type="button" onClick={onDismiss} disabled={busy}>{dismissLabel}</button>
        </div>
      </header>
      {children}
      <div className="dcc-alignment-panels" role="radiogroup" aria-labelledby={id}>
        {options.map(({ value, label, description, disabled }) => (
          <label key={value} className="dcc-alignment-option">
            <input type="radio" name={id} value={value} checked={selected === value} disabled={busy || disabled}
              aria-labelledby={`${id}-label-${value}`} aria-describedby={`${id}-description-${value}`}
              onChange={() => onSelect(value)} />
            <strong id={`${id}-label-${value}`}>{label}</strong>
            <span id={`${id}-description-${value}`}>{description}</span>
          </label>
        ))}
      </div>
      <footer>
        <button type="button" disabled={busy || !available} onClick={() => available && onConfirm(available.value)}>Confirm</button>
      </footer>
    </dialog>
  );
}
