import { themeModeHref } from "./theme-location";
import { useContext, useEffect, useState } from "react";
import {
  themePaletteCss,
  loadThemeDesign,
  watchActiveTheme,
  themePreferences,
  themeSafeMode,
  themeSample,
  type InstalledTheme,
  type StyleGroup,
  type ThemePreferences
} from "@devils-toys/shared";
import { ThemeCatalog } from "./theme-catalog";
import "./theme-design.css";

export function ThemeStyles({ active }: { active: string }) {
  const themes = useContext(ThemeCatalog);
  const current = themes.find((t) => t.id === active);
  const [css, setCss] = useState("");
  useEffect(() => watchActiveTheme(current, setCss), [current]);
  useEffect(() => {
    const sync = (event: AnimationEvent) => {
      if (event.animationName !== "dt-theme-pulse" || !(event.target instanceof Element)) return;
      const clock = document.timeline.currentTime;
      if (typeof clock !== "number") return;
      for (const anim of event.target.getAnimations())
        if (anim instanceof CSSAnimation && anim.animationName === event.animationName)
          anim.startTime = clock - (clock % 3000);
    };
    document.addEventListener("animationstart", sync);
    return () => {
      document.removeEventListener("animationstart", sync);
    };
  }, []);
  return (
    <style>
      {themeSafeMode()
        ? ""
        : themes
            .filter((t) => t !== current)
            .map((t) => themePaletteCss(t))
            .join("") + css}
    </style>
  );
}

function useDesign(theme: InstalledTheme, open: boolean) {
  const [result, setResult] = useState<{ ref: InstalledTheme["designRef"]; design?: InstalledTheme["design"] }>();
  const ref = theme.designRef;
  useEffect(() => {
    if (!ref || !open || theme.design) return;
    let current = true;
    loadThemeDesign(theme.id, ref).then(
      (design) => {
        if (current) setResult({ ref, design });
      },
      () => {
        if (current) setResult({ ref });
      }
    );
    return () => {
      current = false;
    };
  }, [theme.id, ref, open, theme.design]);
  const loaded = result?.ref === ref ? result : undefined;
  return { info: theme.design ?? loaded?.design, failed: !!loaded && !loaded.design };
}

function LoadingDesign({ failed }: { failed: boolean }) {
  return <p role="status">{failed ? "Design unavailable. Reopen to retry." : "Loading design…"}</p>;
}

export function Attribution({ theme }: { theme: InstalledTheme }) {
  const [open, setOpen] = useState(false);
  const { info, failed } = useDesign(theme, open);
  const meta = theme.designRef ?? info;
  if (!meta) return null;
  return (
    <details className="theme-credit" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {theme.name} · {meta.version}
        {meta.author && " by " + meta.author}
      </summary>
      {open && !info && <LoadingDesign failed={failed} />}
      {info && (
        <>
          {info.description && <p>{info.description}</p>}
          <p>{[info.copyright, info.license].filter(Boolean).join(" · ")}</p>
          {info.homepage && (
            <a href={info.homepage} rel="noopener noreferrer" target="_blank">
              Homepage
            </a>
          )}{" "}
          {info.source && (
            <a href={info.source} rel="noopener noreferrer" target="_blank">
              Source
            </a>
          )}
          {info.notices.map((n, i) => (
            <pre key={i}>{n}</pre>
          ))}
        </>
      )}
    </details>
  );
}
export function ThemeCredits() {
  const installed = useContext(ThemeCatalog).filter((t) => t.designRef || t.design);
  if (!installed.length) return null;
  return (
    <section data-theme-protected="" className="theme-credits">
      <h3>Installed themes</h3>
      {installed.map((t) => (
        <Attribution key={t.id} theme={t} />
      ))}
    </section>
  );
}

const options: [StyleGroup, string][] = [
  ["effects", "Visual effects"],
  ["motion", "Motion and transitions"],
  ["graphics", "Screen effects"],
  ["fonts", "Custom typography"],
  ["cursors", "Custom cursors"]
];
export function ThemeOptions({ id }: { id: string }) {
  const theme = useContext(ThemeCatalog).find((t) => t.id === id);
  return theme?.designRef || theme?.design ? (
    <DesignPreview key={theme.designRef?.hash ?? theme.design?.hash} theme={theme} personal />
  ) : null;
}

export function DesignPreview({ theme, personal = false }: { theme: InstalledTheme; personal?: boolean }) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<ThemePreferences>(() => (personal ? themePreferences(theme.id) : {}));
  const [error, setError] = useState("");
  const { info, failed } = useDesign(theme, open);
  if (!info && !theme.designRef) return null;
  function update(next: ThemePreferences) {
    setPrefs(next);
    if (personal)
      try {
        localStorage.setItem("dt-visual:" + theme.id, JSON.stringify(next));
        window.dispatchEvent(new Event("theme-preferences"));
      } catch {
        setError("This browser cannot save appearance settings.");
      }
  }
  const preview = info?.preview ?? theme.designRef?.preview;
  const variant = info?.looks.find((v) => v.id === prefs.variant)?.id ?? "default";
  return (
    <div className="theme-options" data-theme-protected="">
      <Attribution theme={theme} />
      {!themeSafeMode() && preview && <img src={preview} loading="lazy" alt={theme.name + " preview"} />}
      {themeSafeMode() && (
        <p>
          Safe mode is on. <a href={themeModeHref(false)}>Enable themes</a>
        </p>
      )}
      {!themeSafeMode() && theme.room && (
        <details onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{personal ? "Personal display settings" : "Preview design"}</summary>
          {open && !info && <LoadingDesign failed={failed} />}
          {open && info && (
            <>
              {info.looks.length > 1 && (
                <label>
                  Variant{" "}
                  <select value={variant} onChange={(e) => update({ ...prefs, variant: e.target.value })}>
                    {info.looks.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <iframe
                sandbox="allow-same-origin"
                title={theme.name + " sample"}
                srcDoc={themeSample({ ...theme, design: info }, prefs)}
              />
              {options.map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={!prefs.disabled?.includes(key)}
                    onChange={(e) =>
                      update({
                        ...prefs,
                        disabled: e.target.checked
                          ? prefs.disabled?.filter((k) => k !== key)
                          : [...(prefs.disabled ?? []), key]
                      })
                    }
                  />
                  {label}
                </label>
              ))}

              {error && <p role="alert">{error}</p>}
            </>
          )}
          {personal && open && (
            <small>
              Saved for this browser. Reduced motion follows your device.{" "}
              <a href={themeModeHref(true)}>Reload in safe mode</a>
            </small>
          )}
        </details>
      )}
    </div>
  );
}
