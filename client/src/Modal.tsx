import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({
  title,
  onClose,
  children,
  headerAction,
  titleAction,
  showEyebrow = true,
  wide = false
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  headerAction?: ReactNode;
  titleAction?: ReactNode;
  showEyebrow?: boolean;
  wide?: boolean;
}) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [onClose]);

  const close = (
    <button onClick={onClose} aria-label="Close">
      <X />
    </button>
  );
  return (
    <div
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          {showEyebrow && <p className="eyebrow">The Devil’s Toys</p>}
          {titleAction ? (
            <div className="modal-title-row">
              <h2>{title}</h2>
              {titleAction}
            </div>
          ) : (
            <h2>{title}</h2>
          )}
          {headerAction ? (
            <div className="modal-header-actions">
              {headerAction}
              {close}
            </div>
          ) : (
            close
          )}
        </header>
        {children}
      </section>
    </div>
  );
}
