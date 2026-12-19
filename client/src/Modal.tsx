import { useDialogEscape } from "./useDialogEscape";
import { RuleTray } from "./DccRuleBook";
import type { ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({
  title,
  onClose,
  children,
  headerAction,
  titleAction,
  sidePanel,
  showEyebrow = true,
  wide = false
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  headerAction?: ReactNode;
  titleAction?: ReactNode;
  sidePanel?: ReactNode;
  showEyebrow?: boolean;
  wide?: boolean;
}) {
  const escapeRef = useDialogEscape(onClose);

  const close = (
    <button onClick={onClose} aria-label="Close">
      <X />
    </button>
  );
  const content = (
    <section
      className={`modal ${wide ? "modal-wide" : ""}`}
      role={sidePanel ? undefined : "dialog"}
      aria-modal={sidePanel ? undefined : true}
      aria-label={sidePanel ? undefined : title}
    >
      <header>
        {showEyebrow && <p className="eyebrow">The Devil’s Toys</p>}
        {titleAction ? (
          <div className="modal-title-row">
            <h2 data-ui="window-title">{title}</h2>
            {titleAction}
          </div>
        ) : (
          <h2 data-ui="window-title">{title}</h2>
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
      <RuleTray />
    </section>
  );
  return (
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {sidePanel ? (
        <div
          className={`modal-with-side-panel${wide ? " modal-with-side-panel-wide" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <div className="modal-side-panel">{sidePanel}</div>
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  );
}
