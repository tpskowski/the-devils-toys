import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  useLayoutEffect,
  type CSSProperties,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BookOpen, X } from "lucide-react";
import { useDialogEscape } from "./useDialogEscape";
import "./DccOccupationHelp.css";

export const SheetRuleContext = createContext<((id: string, label: string, body: ReactNode) => ReactNode) | undefined>(
  undefined
);

export function DccRuleBook({ label, children }: { label: string; children: ReactNode }) {
  const shared = useContext(SheetRuleContext);
  const id = useId();
  if (shared) return shared(`inline-${id}`, label, children);
  return <RuleBook label={label}>{children}</RuleBook>;
}

export function RuleTray() {
  return <aside className="character-rule-tray" aria-label="Pinned rules" />;
}

export function RuleBook({
  label,
  children,
  sheet,
  onPreview,
  link
}: {
  label: string;
  children: ReactNode;
  sheet?: boolean;
  onPreview?: () => void;
  link?: () => string | undefined;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"closed" | "preview" | "pinned">("closed");
  const pinned = state === "pinned";
  const open = state !== "closed";
  const tray = pinned ? trigger.current?.closest(".modal")?.querySelector(":scope > .character-rule-tray") : null;
  const href = pinned && link?.();
  const escape = useDialogEscape(() => setState("closed"));
  const preview = () => {
    if (!open) {
      onPreview?.();
      setState("preview");
    }
  };
  const leave = () => setState((current) => (current === "preview" ? "closed" : current));

  useLayoutEffect(() => {
    const element = panel.current;
    const anchor = trigger.current?.parentElement;
    if (!element || !anchor) return;
    if (tray) {
      tray.scrollLeft = tray.scrollWidth;
    } else if (!sheet) {
      element.showPopover();
    } else {
      const modal = anchor.closest<HTMLElement>(".character-modal");
      if (modal) return positionPreview(modal, anchor, element);
    }
  }, [state, tray, sheet]);

  const content = open && (
    <div
      id={id}
      ref={panel}
      popover={!sheet && !tray ? "manual" : undefined}
      className={`character-rule-popover${pinned ? " pinned" : ""}`}
      role={pinned ? "dialog" : "tooltip"}
      aria-label={pinned ? `${label} rules` : undefined}
      aria-live="polite"
    >
      <header ref={escape}>
        {href ? (
          <a
            className="character-rule-jump"
            href={href}
            target="_blank"
            rel="noreferrer"
            title={`Open ${label} in the full rules`}
          >
            {label}
            <ArrowUpRight aria-hidden="true" />
          </a>
        ) : (
          <strong>{label}</strong>
        )}
        {pinned ? (
          <button
            type="button"
            className="character-rule-close"
            aria-label={`Close ${label} rules`}
            onClick={() => {
              trigger.current?.focus({ preventScroll: true });
              setState("closed");
            }}
          >
            <X size={16} />
          </button>
        ) : (
          <span>Click to keep open</span>
        )}
      </header>
      <div className="character-rule-content markdown">{children}</div>
    </div>
  );
  return (
    <span
      className={sheet ? "character-rule-help" : "character-rule-help dcc-standalone-book"}
      style={sheet ? undefined : ({ "--book-anchor": "--book-" + id.replace(/[^\w-]/g, "") } as CSSProperties)}
      onMouseEnter={preview}
      onMouseLeave={leave}
      onFocus={preview}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) leave();
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label={`Show ${label} rules`}
        aria-expanded={open}
        aria-pressed={pinned}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) onPreview?.();
          setState(pinned ? "closed" : "pinned");
        }}
      >
        <BookOpen />
      </button>
      {tray ? createPortal(content, tray) : content}
    </span>
  );
}

function positionPreview(modal: HTMLElement, anchor: HTMLElement, popover: HTMLElement) {
  const header = modal.querySelector(":scope > header");

  const positionPopover = () => {
    const anchorBounds = anchor.getBoundingClientRect();
    const modalBounds = modal.getBoundingClientRect();
    const inset = 8;
    const gap = 6;
    const left = modalBounds.left + modal.clientLeft + inset;
    const right = left + modal.clientWidth - 2 * inset;
    const top = (header?.getBoundingClientRect().bottom ?? modalBounds.top) + inset;
    const tray = modal.querySelector(":scope > .character-rule-tray");
    const bottom = modalBounds.top + modal.clientTop + modal.clientHeight - inset - (tray?.clientHeight ?? 0);

    popover.style.maxWidth = `${right - left}px`;
    const width = popover.offsetWidth;
    popover.style.left = `${Math.max(left, Math.min(anchorBounds.right - width, right - width)) - anchorBounds.left}px`;
    popover.style.visibility = anchorBounds.bottom <= top || anchorBounds.top >= bottom ? "hidden" : "visible";

    const below = Math.max(0, bottom - anchorBounds.bottom - gap);
    const above = Math.max(0, anchorBounds.top - top - gap);
    popover.style.maxHeight = "";
    const openAbove = popover.offsetHeight > below && above > below;
    popover.style.maxHeight = `${openAbove ? above : below}px`;
    popover.style.top = `${openAbove ? -gap - popover.offsetHeight : anchorBounds.height + gap}px`;
  };

  positionPopover();
  modal.addEventListener("scroll", positionPopover, { passive: true });
  const observer = new ResizeObserver(positionPopover);
  observer.observe(modal);
  const tray = modal.querySelector(":scope > .character-rule-tray");
  if (tray) observer.observe(tray);
  if (popover.lastElementChild) observer.observe(popover.lastElementChild);
  return () => {
    modal.removeEventListener("scroll", positionPopover);
    observer.disconnect();
  };
}
