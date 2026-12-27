import { useThemeCatalog } from "./theme-catalog";
import { useEffect, useRef, type ReactNode } from "react";
import { ThemeInfo } from "./ThemeInfo";
import { usesFoil } from "./dice-texture-assets";
import {
  type DicePresentationPolicy,
  supportsDiceTextures,
  diceAppearance,
  DEFAULT_DICE_PREFERENCES,
  type DiceThemeId,
  type ThemeId
} from "@devils-toys/shared";

export function ThemePicker({
  value,
  names,
  presentation,
  onChange
}: {
  value: ThemeId;
  names: Record<ThemeId, string>;
  presentation?: DicePresentationPolicy;
  onChange: (theme: ThemeId) => void;
}) {
  const { rooms, dice } = useThemeCatalog();
  names = { ...names, ...rooms };
  return (
    <PalettePicker
      value={value}
      names={names}
      options={Object.keys(names)}
      onChange={onChange}
      label="Theme"
      menuLabel="Themes"
      palette={(theme) => (
        <ThemeInfo
          theme={theme}
          name={names[theme]}
          appearance={
            dice[theme] &&
            diceAppearance(
              DEFAULT_DICE_PREFERENCES,
              theme,
              supportsDiceTextures(presentation) ||
                (presentation?.customDice !== false && usesFoil(dice[theme]?.texture)),
              dice
            )
          }
        />
      )}
    />
  );
}

export function DiceThemePicker({
  value,
  roomTheme,
  triggerLabel,
  saving,
  presentation,
  onChange
}: {
  value: DiceThemeId | "room" | "custom" | undefined;
  triggerLabel?: string;
  saving?: boolean;
  roomTheme: DiceThemeId;
  presentation?: DicePresentationPolicy;
  onChange: (theme: DiceThemeId | "room") => void;
}) {
  const { dice } = useThemeCatalog();
  const diceThemeNames: Record<string, string> = Object.fromEntries(
    Object.entries(dice).map(([id, t]) => [id, t.name])
  );
  return (
    <PalettePicker
      value={value === "custom" ? undefined : value}
      fallback={value === "custom" ? "Custom colors" : undefined}
      triggerLabel={triggerLabel}
      saving={saving}
      names={{ room: "Match theme", ...diceThemeNames }}
      options={["room", ...Object.keys(dice)]}
      onChange={onChange}
      label="Dice theme"
      menuLabel="Dice themes"
      palette={(theme) => (
        <ThemeInfo
          name={theme === "room" ? "Match theme" : diceThemeNames[theme]}
          appearance={diceAppearance(
            { ...DEFAULT_DICE_PREFERENCES, theme },
            roomTheme,
            supportsDiceTextures(presentation) ||
              (presentation?.customDice !== false && usesFoil(dice[theme === "room" ? roomTheme : theme]?.texture)),
            dice
          )}
        />
      )}
    />
  );
}

function PalettePicker<T extends string>({
  value,
  names,
  options,
  onChange,
  label,
  menuLabel,
  triggerLabel,
  saving,
  palette,
  fallback
}: {
  value: T | undefined;
  triggerLabel?: string;
  saving?: boolean;
  names: Record<T, string>;
  options: readonly T[];
  onChange: (value: T) => void;
  label: string;
  menuLabel: string;
  fallback?: string;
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
      className={triggerLabel ? "theme-picker dice-settings-picker" : "theme-picker"}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !picker.current?.open) return;
        event.preventDefault();
        event.stopPropagation();
        picker.current.open = false;
        picker.current.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={triggerLabel ?? (value && `${label}: ${names[value]}`)} title={value && names[value]}>
        {triggerLabel ?? (value ? palette(value) : fallback)}
      </summary>
      <div
        className="theme-picker-menu"
        role="listbox"
        aria-label={menuLabel}
        style={triggerLabel ? { gridTemplateRows: `repeat(${Math.ceil(options.length / 2)}, auto)` } : undefined}
      >
        {options.map((theme) => (
          <button
            type="button"
            role="option"
            disabled={saving}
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
