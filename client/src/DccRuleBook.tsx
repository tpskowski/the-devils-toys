import { createContext, useContext, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BookOpen } from "lucide-react";
import "./DccOccupationHelp.css";

export const SheetRuleContext = createContext<((id: string, label: string, body: ReactNode) => ReactNode) | undefined>(
  undefined
);

export function DccRuleBook({ label, children }: { label: string; children: ReactNode }) {
  const shared = useContext(SheetRuleContext);
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"closed" | "preview" | "pinned">("closed");
  if (shared) return shared(`inline-${id}`, label, children);
  const preview = () => {
    if (state === "closed") {
      panel.current?.showPopover();
      setState("preview");
    }
  };
  const leave = () => {
    if (state === "preview") panel.current?.hidePopover();
  };
  return (
    <span
      className="character-rule-help dcc-standalone-book"
      style={{ "--book-anchor": "--book-" + id.replace(/[^\w-]/g, "") } as CSSProperties}
      onMouseEnter={preview}
      onMouseLeave={leave}
      onFocus={preview}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) leave();
      }}
    >
      <button
        type="button"
        aria-label={`Show ${label} rules`}
        aria-expanded={state !== "closed"}
        aria-controls={id}
        onClick={() => {
          panel.current?.showPopover();
          setState("pinned");
        }}
      >
        <BookOpen />
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        role={state === "pinned" ? "dialog" : "tooltip"}
        aria-label={label}
        onToggle={(event) => {
          if (event.newState === "closed") setState("closed");
        }}
        className={`character-rule-popover${state === "pinned" ? " pinned" : ""}`}
      >
        <header>
          <strong>{label}</strong>
          <span>{state === "pinned" ? "Pinned · click outside to close" : "Click to keep open"}</span>
        </header>
        <div className="character-rule-content markdown">{state !== "closed" && children}</div>
      </div>
    </span>
  );
}
