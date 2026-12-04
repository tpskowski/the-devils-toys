import { useEffect, useRef, type ReactNode } from "react";
import { diceTexturePreviewStyle } from "./dice-texture-assets";
import {
  DICE_THEMES,
  DICE_THEME_IDS,
  THEME_IDS,
  type DiceAppearance,
  type DiceThemeId,
  type ThemeId
} from "@devils-toys/shared";

const diceThemeNames = Object.fromEntries(DICE_THEME_IDS.map((id) => [id, DICE_THEMES[id].name])) as Record<
  DiceThemeId,
  string
>;

export function ThemePalette({ theme }: { theme: ThemeId }) {
  return (
    <span className={`theme-palette theme-${theme}`} aria-hidden="true">
      <span className="theme-palette-main" />
      <span className="theme-palette-accent" />
      <span className="theme-palette-hostile" />
      <span className="theme-palette-text" />
      <span className="theme-palette-friendly" />
    </span>
  );
}

export function ThemePicker({
  value,
  names,
  onChange
}: {
  value: ThemeId;
  names: Record<ThemeId, string>;
  onChange: (theme: ThemeId) => void;
}) {
  return (
    <PalettePicker
      value={value}
      names={names}
      options={THEME_IDS}
      onChange={onChange}
      label="Theme"
      menuLabel="Themes"
      palette={(theme) => <ThemePalette theme={theme} />}
    />
  );
}

export function DiceThemePicker({
  value,
  roomTheme,
  texturesSupported = true,
  onChange
}: {
  value: DiceThemeId | "room";
  roomTheme: ThemeId;
  texturesSupported?: boolean;
  onChange: (theme: DiceThemeId | "room") => void;
}) {
  return (
    <PalettePicker
      value={value}
      names={{ room: "Match room theme", ...diceThemeNames }}
      options={["room", ...DICE_THEME_IDS]}
      onChange={onChange}
      label="Dice theme"
      menuLabel="Dice themes"
      palette={(theme) => (
        <DicePalette
          appearance={DICE_THEMES[theme === "room" ? roomTheme : theme]}
          caption={theme === "room" ? "Match room theme" : undefined}
          texturesSupported={texturesSupported}
        />
      )}
    />
  );
}

function DicePalette({
  appearance,
  caption,
  texturesSupported
}: {
  appearance: DiceAppearance & { name: string };
  caption?: string;
  texturesSupported: boolean;
}) {
  const textureStyle = texturesSupported && diceTexturePreviewStyle(appearance.texture);
  return (
    <span className="theme-palette dice-theme-palette" aria-hidden="true">
      <span style={{ background: appearance.body, color: appearance.ink }}>
        {textureStyle && <span className="dice-theme-face" style={textureStyle} />}
        {caption ?? (textureStyle ? appearance.name : undefined)}
      </span>
      <span style={{ background: appearance.ink }} />
      <span style={{ background: appearance.accent }} />
    </span>
  );
}

function PalettePicker<T extends string>({
  value,
  names,
  options,
  onChange,
  label,
  menuLabel,
  palette
}: {
  value: T;
  names: Record<T, string>;
  options: readonly T[];
  onChange: (value: T) => void;
  label: string;
  menuLabel: string;
  palette: (value: T) => ReactNode;
}) {
  const picker = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function closeOnPointerDown(event: PointerEvent) {
      if (picker.current?.open && event.target instanceof Node && !picker.current.contains(event.target)) {
        picker.current.open = false;
      }
    }
    document.addEventListener("pointerdown", closeOnPointerDown);
    return () => document.removeEventListener("pointerdown", closeOnPointerDown);
  }, []);

  return (
    <details
      ref={picker}
      className="theme-picker"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !picker.current?.open) return;
        event.preventDefault();
        event.stopPropagation();
        picker.current.open = false;
        picker.current.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={`${label}: ${names[value]}`} title={names[value]}>
        {palette(value)}
      </summary>
      <div className="theme-picker-menu" role="listbox" aria-label={menuLabel}>
        {options.map((theme) => (
          <button
            type="button"
            role="option"
            aria-label={names[theme]}
            aria-selected={theme === value}
            title={names[theme]}
            key={theme}
            className={`theme-picker-option ${theme === value ? "selected" : ""}`}
            onClick={() => {
              onChange(theme);
              if (picker.current) {
                picker.current.open = false;
                picker.current.querySelector("summary")?.focus();
              }
            }}
          >
            {palette(theme)}
          </button>
        ))}
      </div>
    </details>
  );
}
