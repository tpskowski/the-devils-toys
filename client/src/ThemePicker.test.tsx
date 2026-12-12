import { ThemeCatalog } from "./theme-catalog";
import { parseTheme } from "@devils-toys/shared";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_DICE_PREFERENCES, DICE_THEMES, DICE_THEME_IDS, THEME_IDS, type ThemeId } from "@devils-toys/shared";
import { AppearanceModal } from "./AppearanceModal";
import { AppearanceDicePreview } from "./AppearanceDicePreview";
import { DicePreferencesPanel } from "./DicePreferencesPanel";
import { ThemePicker } from "./ThemePicker";

const names = {
  ...Object.fromEntries(THEME_IDS.map((theme) => [theme, `Name for ${theme}`])),
  "chinese-cigarettes": "Chinese Cigarettes"
} as Record<ThemeId, string>;
const themeStyles = readFileSync(new URL("../../shared/styles/theme.css", import.meta.url), "utf8");

function relativeLuminance(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((index) => {
    const srgb = parseInt(hex.slice(index, index + 2), 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("ThemePicker", () => {
  it("renders a named row with a matching die for the selected theme and every option", () => {
    const html = renderToStaticMarkup(createElement(ThemePicker, { value: "used", names, onChange() {} }));

    expect(html.match(/class="appearance-die[ "]/g)).toHaveLength(THEME_IDS.length + 1);
    for (const theme of THEME_IDS) {
      expect(html).toContain(`class="appearance-swatch theme-${theme}"`);
      expect(html).toContain(`>${names[theme]}<`);
    }
  });
});

describe("dice themes", () => {
  it("only shows a d6 close-up when the room permits a d6", () => {
    const preview = { name: "Used Universe", appearance: DICE_THEMES.used };
    const withoutD6 = renderToStaticMarkup(createElement(AppearanceDicePreview, { preview, definitions: ["d10"] }));
    const withD6 = renderToStaticMarkup(createElement(AppearanceDicePreview, { preview, definitions: ["d6"] }));
    expect(withoutD6).not.toContain("d6 close-up");
    expect(withD6).toContain("d6 close-up");
  });

  it("keeps dice preferences accessible in a text-only room without offering an animated preview", () => {
    const html = renderToStaticMarkup(
      createElement(DicePreferencesPanel, {
        preferences: DEFAULT_DICE_PREFERENCES,
        onChanged() {},
        theme: "used",
        roomEnabled: true,
        presentation: { shapes: [], customDice: false }
      })
    );
    expect(html).toContain("Save dice preferences");
    expect(html).not.toContain("Preview roll");
  });

  it.each(THEME_IDS)("keeps each matching-dice color readable on %s", (theme) => {
    const declaration = themeStyles.match(new RegExp(`\\.theme-${theme}\\s*\\{([^}]*--surface:[^}]*)\\}`))?.[1] ?? "";
    const tokens = new Map([...declaration.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
    const surface = tokens.get("--surface")!;
    const colors = [1, 2, 3, 4].map((group) => {
      const color = tokens.get(`--dice-match-${group}`)!;
      const alias = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
      return alias ? tokens.get(alias)! : color;
    });
    expect(new Set(colors).size).toBe(4);
    for (const color of colors) expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(THEME_IDS)("distinguishes %s dice from their room and keeps the numbers and edges readable", (theme) => {
    const background = themeStyles.match(new RegExp(`\\.theme-${theme}\\s*\\{\\s*--bg:\\s*(#[0-9a-f]{6})`))?.[1];
    expect(background).toBeDefined();
    const { body, ink, accent } = DICE_THEMES[theme];
    expect(contrast(body, background!)).toBeGreaterThanOrEqual(2);
    expect(contrast(body, ink)).toBeGreaterThanOrEqual(6);
    expect(contrast(body, accent)).toBeGreaterThanOrEqual(2);
  });

  it("pairs independent theme and dice controls when the room enables 3D dice", () => {
    const props = {
      roomTheme: "used" as const,
      themeNames: names,
      personalTheme: undefined,
      onChoose() {},
      onPreviewTheme() {},
      onClose() {}
    };
    const sample = parseTheme(
      JSON.parse(readFileSync(new URL("../../fixtures/harbor.theme.json", import.meta.url), "utf8"))
    );
    const mixed = renderToStaticMarkup(
      <ThemeCatalog.Provider
        value={[
          sample,
          { ...sample, id: "installed-room", name: "Room palette", dice: undefined },
          { ...sample, id: "installed-dice", name: "Dice palette", room: undefined }
        ]}
      >
        <AppearanceModal {...props} roomTheme={sample.id} dice={{ roomTheme: sample.id, onChanged() {} }} />
      </ThemeCatalog.Provider>
    );
    expect(mixed).toContain("Room palette room theme");
    expect(mixed).not.toContain("Room palette dice");
    expect(mixed).toContain("Dice palette dice");
    expect(mixed).not.toContain("Dice palette room theme");
    expect(mixed).toContain("Harbor at Dusk dice");
    expect(mixed).toContain("Harbor at Dusk room theme");
    expect(mixed).toContain("--die-body:#f5b66b");
    const roomOnly = renderToStaticMarkup(createElement(AppearanceModal, props));
    expect(roomOnly).toContain('aria-label="Match the room appearance"');
    expect(roomOnly).not.toContain('name="appearance-dice-theme"');
    expect(roomOnly).toContain('aria-label="Chinese Cigarettes room theme"');
    expect(roomOnly).toContain('aria-label="Preview Match the room theme"');

    const html = renderToStaticMarkup(
      createElement(AppearanceModal, {
        ...props,
        personalTheme: "used",
        dice: { preferences: DEFAULT_DICE_PREFERENCES, roomTheme: "grim", onChanged() {} }
      })
    );
    expect(html).toMatch(/aria-label="Match theme"[^>]*checked=""/);
    expect(html).toMatch(/aria-label="Name for used room theme"[^>]*checked=""/);
    expect(html).toContain('scope="col">Collection</th>');
    expect(html).toContain('aria-label="Preview theme"');
    expect(html).toContain('aria-label="Preview dice"');
    expect(html).toContain(`--die-body:${DICE_THEMES.grim.body};--die-ink:${DICE_THEMES.grim.ink}`);
    for (const theme of THEME_IDS) {
      expect(html).toContain(`aria-label="${names[theme]} room theme"`);
      expect(html).toContain(`aria-label="Preview ${names[theme]} theme"`);
    }
    for (const id of DICE_THEME_IDS) {
      expect(html).toContain(`aria-label="${DICE_THEMES[id].name} dice"`);
      expect(html).toContain(`aria-label="Preview ${DICE_THEMES[id].name} dice"`);
    }
    expect(html).not.toContain("First Edition room theme");
    expect(html).not.toContain("Preview First Edition theme");
    expect(html).not.toContain("Midnight Gold");
    expect(html).not.toContain("Sea Glass");

    const solidOnly = renderToStaticMarkup(
      createElement(AppearanceModal, {
        ...props,
        presentation: { shapes: [], customDice: false },
        dice: { roomTheme: "chinese-cigarettes", onChanged() {} }
      })
    );
    expect(solidOnly).toContain('aria-label="Chinese Cigarettes room theme"');
    expect(solidOnly).not.toContain("appearance-die-textured");
    expect(solidOnly).not.toContain("Preview First Edition dice");

    for (const preview of [false, true]) {
      const withoutPreferences = renderToStaticMarkup(
        createElement(AppearanceModal, {
          ...props,
          dice: { roomTheme: "grim", preview, onChanged() {} }
        })
      );
      expect(withoutPreferences).toMatch(/aria-label="Match theme"[^>]*checked=""/);
      if (preview) expect(withoutPreferences).toContain("Dice scheme choices here apply only to this simulation.");
    }
  });
});
