import { useDialogEscape } from "./useDialogEscape";
import { useState } from "react";
import { Check, Copy, RefreshCw, X } from "lucide-react";

/**
 * What to do when the editor is not running. It is a separate process by
 * design — that is what lets it be restarted without disturbing a game — so the
 * honest answer to a dead link is the command that starts it.
 */
export function TablesAppDialog({
  command,
  explicitDataDir,
  url,
  checking,
  onRecheck,
  onClose
}: {
  command: string | undefined;
  explicitDataDir?: boolean;
  url: string;
  checking: boolean;
  onRecheck: () => void;
  onClose: () => void;
}) {
  const escapeRef = useDialogEscape(onClose);
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // A browser that refuses the clipboard still shows the command to read.
    }
  }

  return (
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal tables-app-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Start The Devil's Tables"
      >
        <header>
          <p className="eyebrow">Not running</p>
          <h2>The Devil&rsquo;s Tables</h2>
          <button onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="tables-app-body">
          <p className="modal-intro">
            The table editor runs as its own process, so it can be started and stopped without touching a game in
            progress. Nothing is running at <code>{url}</code> yet. Use the same working directory and environment as
            the game, including any <code>DEVILS_TOYS_DATA_DIR</code> and <code>DEVILS_TABLES_PORT</code> settings.
          </p>

          {explicitDataDir && command && (
            <p>
              Before running this command, append the game’s data directory in quotes after <code>--data-dir</code>.
            </p>
          )}
          {command ? (
            <div className="tables-app-command">
              <code>{command}</code>
              <button type="button" onClick={copy} title="Copy the command">
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          ) : (
            <p>
              Set <code>DEVILS_TOYS_DATA_DIR</code> to the game’s data directory before running{" "}
              <code>npm run dev:tables</code> in a development checkout.
            </p>
          )}

          <p className="empty-note">
            It shares this server&rsquo;s database and sign-in, and leaving it stopped costs a game nothing.
          </p>

          <div className="tables-app-actions">
            <button type="button" onClick={onRecheck} disabled={checking}>
              <RefreshCw size={15} /> {checking ? "Checking…" : "Check again"}
            </button>
            <a className="primary-button" href={url} target="_blank" rel="noreferrer">
              Open it anyway
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
