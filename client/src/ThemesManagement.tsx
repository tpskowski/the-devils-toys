import { THEME_API } from "@devils-toys/shared";
import { DesignPreview } from "./ThemeDesign";
import { useEffect, useContext, useState, type CSSProperties } from "react";
import { compareSystemVersions, parseThemeBundle, type ThemeListing, type InstalledTheme } from "@devils-toys/shared";
import { ThemeCatalog } from "./theme-catalog";
import { ThemeInfo } from "./ThemeInfo";
import { ApiError, api } from "./api";

function ThemeRow({
  theme,
  action,
  busy,
  run
}: {
  theme: InstalledTheme;
  action: string;
  busy: boolean;
  run: () => void;
}) {
  const colors = theme.room?.colors;
  return (
    <div className="install-theme-row">
      <div
        className="install-theme-sample"
        style={
          colors
            ? (Object.fromEntries(Object.entries(colors).map(([key, value]) => ["--" + key, value])) as CSSProperties)
            : undefined
        }
      >
        <ThemeInfo
          name={theme.name}
          appearance={theme.dice}
          detail={theme.room ? (theme.dice ? "Room + dice" : "Room only") : "Dice only"}
        />
        {colors && (
          <div className="install-theme-colors" aria-hidden="true">
            {[colors.rail, colors.bg, colors.friendly, colors.hostile, colors.accent].map((background, i) => (
              <span key={i} style={{ background }} />
            ))}
          </div>
        )}
      </div>
      <code>{theme.id}</code>
      <button className="secondary-button" disabled={busy} onClick={run}>
        {action}
      </button>
    </div>
  );
}

export function ThemesManagement({ refresh }: { refresh?: () => Promise<void> }) {
  const installed = useContext(ThemeCatalog);
  const [listings, setListings] = useState<ThemeListing[]>([]);
  const [url, setUrl] = useState("");
  const [choices, setChoices] = useState<InstalledTheme[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function browse(source?: string, entry?: ThemeListing, file?: File) {
    void perform(async () => {
      setChoices([]);
      if (!entry) setListings([]);
      if (file && !file.name.toLowerCase().endsWith(".zip")) {
        if (file.size > 512 * 1024) throw new Error("Choose a JSON file up to 512 KB.");
        setChoices(parseThemeBundle(JSON.parse(await file.text())));
        return;
      }
      if (file && file.size > 8 * 1024 * 1024) throw new Error("Choose a theme ZIP up to 8 MiB.");
      const form = new FormData();
      if (file) form.append("bundle", file);
      const result = await api<{ themes: InstalledTheme[]; listings?: ThemeListing[] }>(
        "/api/management/themes/preview",
        { method: "POST", body: file ? form : JSON.stringify({ url: source, entry }) }
      );
      setChoices(result.themes);
      if (result.listings) setListings(result.listings);
      if (!result.themes.length && !result.listings?.length) setNotice("The catalogue is empty.");
    });
  }
  function row(theme: InstalledTheme, remove = false) {
    const previous = installed.find((t) => t.id === theme.id);
    const action = remove ? "Remove" : previous ? "Replace" : "Install";
    const run = () => {
      if (
        previous &&
        !window.confirm(
          remove
            ? `Remove ${previous.name} from this instance?`
            : `Replace ${previous.name} with ${theme.name} everywhere it is used?`
        )
      )
        return;
      void perform(async () => {
        try {
          await api(previous ? "/api/management/themes/" + theme.id : "/api/management/themes", {
            method: remove ? "DELETE" : previous ? "PUT" : "POST",
            body: JSON.stringify(
              remove
                ? { expected: previous?.designRef?.hash ?? previous }
                : theme.design
                  ? { expected: previous?.designRef?.hash ?? previous, bundle: theme.design.hash }
                  : previous
                    ? { expected: previous.designRef?.hash ?? previous, theme }
                    : theme
            )
          });
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) await refresh?.();
          throw error;
        }
        await refresh?.();
        setNotice(theme.name + (remove ? " removed." : previous ? " replaced." : " installed."));
        if (!remove) setChoices((current) => current.filter((t) => t.id !== theme.id));
      });
    };
    return (
      <div key={theme.designRef?.hash ?? theme.design?.hash ?? theme.id}>
        <ThemeRow theme={theme} busy={busy} run={run} action={action} />
        <DesignPreview theme={theme} />
      </div>
    );
  }
  return (
    <section className="install-themes" aria-busy={busy}>
      <h2>Install a theme</h2>
      <p>Preview room designs and dice before adding them to this instance.</p>
      <div className="install-theme-actions">
        <button className="primary-button compact" disabled={busy} onClick={() => browse()}>
          Browse catalogue
        </button>
        <label>
          Upload JSON or .devilstheme.zip{" "}
          <input
            type="file"
            accept=".json,.zip,application/zip,application/json"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) browse(undefined, undefined, file);
            }}
          />
        </label>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          browse(url.trim());
        }}
      >
        <input
          type="url"
          aria-label="Theme or catalogue URL"
          required
          placeholder="https://…/theme.json"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <button className="secondary-button" disabled={busy}>
          Preview URL
        </button>
      </form>
      {error && (
        <p className="management-message error" role="alert">
          {error}
        </p>
      )}
      {(busy || notice) && <p role="status">{busy ? "Working…" : notice}</p>}
      {choices.length > 0 && (
        <>
          <h3>Available to install</h3>
          {choices.map((t) => row(t))}
        </>
      )}
      {listings.length > 0 && (
        <>
          <h3>Catalogue</h3>
          {listings.map((entry) => {
            const existing = installed.find((t) => t.id === entry.id);
            const status = existing?.designRef
              ? compareSystemVersions(existing.designRef.version, entry.version)
              : "unknown";
            const supported = (entry.minApi ?? 1) <= THEME_API;
            return (
              <article key={entry.id} className="theme-listing">
                <strong>
                  {entry.name} · {entry.version}
                </strong>{" "}
                {status === "newer"
                  ? "Update available"
                  : existing?.designRef?.hash === entry.sha256
                    ? "Installed"
                    : existing
                      ? "Different release"
                      : ""}
                <p>{[entry.author, entry.license, entry.description].filter(Boolean).join(" · ")}</p>
                {entry.releaseNotes && <p>{entry.releaseNotes}</p>}
                {!supported && <p>Needs theme API {entry.minApi}</p>}
                <button
                  disabled={busy || !supported}
                  className="secondary-button"
                  onClick={() => browse(undefined, entry)}
                >
                  Review bundle
                </button>
                {entry.preview && <ListingImage url={entry.preview} />}
              </article>
            );
          })}
        </>
      )}
      <h3>Installed themes · {installed.length}</h3>
      {installed.length ? installed.map((t) => row(t, true)) : <p>Only built-in themes are available.</p>}
    </section>
  );
}

function ListingImage({ url }: { url: string }) {
  const [image, setImage] = useState("");
  const [error, setError] = useState(false);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image]
  );
  async function load() {
    try {
      const response = await fetch("/api/management/themes/image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url })
      });
      if (!response.ok) throw new Error();
      setImage(URL.createObjectURL(await response.blob()));
    } catch {
      setError(true);
    }
  }
  return image ? (
    <img src={image} alt="Catalogue preview" />
  ) : (
    <button className="secondary-button" onClick={load}>
      {error ? "Retry image" : "Show image"}
    </button>
  );
}
