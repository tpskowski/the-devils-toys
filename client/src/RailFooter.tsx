import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronUp,
  CircleUserRound,
  FileText,
  KeyRound,
  LifeBuoy,
  LogOut,
  ScrollText,
  Sparkles
} from "lucide-react";
import type { Account } from "@devils-toys/shared";
import { helpPath } from "./help";
import { useDialogEscape } from "./useDialogEscape";

export function RailFooter({
  account,
  preview,
  onDocument,
  onLogout
}: {
  account: Account;
  preview: boolean;
  onDocument: (name: "credits" | "changelog") => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const escapeRef = useDialogEscape(() => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (!footer.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  return (
    <div className="rail-footer">
      <a className="rail-action" href={helpPath()} target="_blank" rel="noreferrer" title="Help and guides">
        <LifeBuoy size={16} /> Help &amp; guides <ArrowUpRight size={14} />
      </a>
      <div ref={footer} className="rail-account">
        <button
          ref={trigger}
          className="account-chip"
          aria-expanded={open}
          aria-controls={open ? "account-links" : undefined}
          title="Account and more"
          onClick={() => setOpen(!open)}
        >
          <CircleUserRound size={22} />
          <span>
            {account.username}
            <small>
              {account.role === "admin" ? "Server admin" : account.role === "gm" ? "Game master" : "Player"}
            </small>
          </span>
          <ChevronUp size={16} />
        </button>
        {open && (
          <nav
            ref={escapeRef}
            id="account-links"
            className="account-links"
            aria-label="Account and more"
            onClick={() => setOpen(false)}
          >
            <button className="rail-action" onClick={() => onDocument("changelog")}>
              <FileText size={16} /> Changelog
            </button>
            <a
              className="rail-action"
              href="https://github.com/tpskowski/the-devils-toys/issues"
              target="_blank"
              rel="noopener noreferrer"
              title="Issues and planned work"
            >
              <ScrollText size={16} /> Issues <ArrowUpRight size={14} />
            </a>
            <button className="rail-action" onClick={() => onDocument("credits")}>
              <Sparkles size={16} /> Credits
            </button>
            {!preview && (
              <a
                className="rail-action"
                href="/account/cli-keys"
                target="_blank"
                rel="noreferrer"
                title="Manage API Keys"
              >
                <KeyRound size={16} /> API Keys <ArrowUpRight size={14} />
              </a>
            )}
            <button className="rail-action" onClick={onLogout}>
              <LogOut size={16} /> Sign out
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
