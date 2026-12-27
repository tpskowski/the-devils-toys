import { useEffect, useId, useRef, type ReactNode } from "react";
import "./DccFunnelAlignment.css";

interface Props<T extends string | number> {
  title: string;
  subtitle?: string;
  titlePrefix?: ReactNode;
  titleHelp?: ReactNode;
  dismissLabel: string;
  onDismiss: () => void;
  onCancel?: () => void;
  dismissInFooter?: boolean;
  options: { value: T; label: string; description: ReactNode; disabled?: boolean }[];
  selected?: T;
  onSelect: (value: T) => void;
  onConfirm: (value: T) => void;
  busy: boolean;
  children?: ReactNode;
}

export function DccChoiceDialog<T extends string | number>({
  title,
  titlePrefix,
  titleHelp,
  subtitle,
  dismissLabel,
  onDismiss,
  onCancel,
  dismissInFooter,
  options,
  selected,
  onSelect,
  onConfirm,
  busy,
  children
}: Props<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const available = options.find((option) => option.value === selected && !option.disabled);

  const dismissButton = (
    <button className="secondary-button" type="button" onClick={onDismiss} disabled={busy}>
      {dismissLabel}
    </button>
  );

  return (
    <dialog
      className="dcc-funnel-alignment"
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) (onCancel ?? onDismiss)();
      }}
    >
      <header>
        <div>
          <h2 id={id} tabIndex={-1} autoFocus={!titlePrefix}>
            {titlePrefix}
            <span className={titleHelp ? "dcc-occupation-with-book" : undefined}>
              <span id={`${id}-title`}>{title}</span>
              {titleHelp}
            </span>
          </h2>
          {subtitle && <p id={`${id}-prompt`}>{subtitle}</p>}
        </div>
        {!dismissInFooter && dismissButton}
      </header>
      {children}
      <div className="dcc-alignment-panels" role="radiogroup" aria-labelledby={subtitle ? `${id}-prompt` : id}>
        {options.map(({ value, label, description, disabled }) => (
          <label key={value} className="dcc-alignment-option">
            <input
              type="radio"
              name={id}
              value={value}
              checked={selected === value}
              disabled={busy || disabled}
              aria-labelledby={`${id}-label-${value}`}
              aria-describedby={`${id}-description-${value}`}
              onChange={() => onSelect(value)}
            />
            <strong id={`${id}-label-${value}`}>{label}</strong>
            <span id={`${id}-description-${value}`}>{description}</span>
          </label>
        ))}
      </div>
      <footer>
        <button
          className="primary-button"
          type="button"
          disabled={busy || !available}
          onClick={() => available && onConfirm(available.value)}
        >
          Confirm
        </button>
        {dismissInFooter && dismissButton}
      </footer>
    </dialog>
  );
}
