import { visualCss, type ThemePreferences } from "./theme-styles.js";
import type { InstalledTheme } from "./themes.js";

// Fixed, application-owned markup. Never interpolate manifest text into HTML.
export function themeSample(theme: InstalledTheme, prefs: ThemePreferences = {}) {
  const styles = visualCss(theme, prefs, true);
  if (styles.includes("<")) throw new Error("Invalid preview style.");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:"><style>
 *{box-sizing:border-box}body{margin:0;font:14px system-ui}
 main{padding:16px;background:var(--bg);color:var(--text)}
 section{position:relative;background:var(--surface);padding:16px;border:1px solid var(--line)}
 header,nav,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}
 h2{margin:0;font-size:20px}button,input{background:var(--surface);color:var(--text);padding:6px;border:1px solid var(--line);max-width:100%;font:inherit}
 button:disabled{opacity:.55}nav{margin:12px 0;justify-content:start}
 .primary-button,.selected{background:var(--accent);color:var(--button-text)}
 .theme-progress{background:linear-gradient(to right,var(--friendly) 65%,var(--line) 0);height:6px}
 [role=alert]{color:var(--hostile);padding:6px}strong{font-size:20px}
 ${styles}</style></head><body><main class="theme-sample"><section class="theme-example-window">
 <header><h2 class="theme-example-title">Expedition</h2><span data-ui="countdown">02:14</span></header>
 <nav><button role="tab" class="selected" aria-selected="true">Crew</button><button role="tab">Log</button><button disabled>Archive</button></nav>
 <label>Scout <input readonly value="Avery" size="10"></label>
 <p class="theme-progress" style="--health-percent:65%"></p>
 <div data-ui="health-bar" data-health="critical" style="--health-percent:20%">Health · 2 / 10</div>
 <p role="alert" data-state="warning">Low reserves</p>
 <article class="message">Avery checks the path. <strong data-ui="dice-result" data-state="success">17</strong></article>
 <footer><p>Round 3</p><button class="primary-button">Roll dice</button></footer>
 </section></main></body></html>`;
}
