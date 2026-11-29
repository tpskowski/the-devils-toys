import { useMemo, useState, type CSSProperties } from "react";
import { Eye } from "lucide-react";
import {
  DEFAULT_DICE_PREFERENCES,
  THEME_IDS,
  diceAppearance,
  standardDiceForPresentation,
  type DiceAppearance,
  type DicePresentationPolicy,
  type DicePreferences,
  type DiceThemeId,
  type ThemeId
} from "@devils-toys/shared";
import { api } from "./api";
import { Modal } from "./Modal";
import { diceTexturePreviewStyle } from "./dice-texture-assets";
import { AppearanceDicePreview, type AppearancePreview } from "./AppearanceDicePreview";

const themes = ["room", ...THEME_IDS] as const;

/**
 * A player's app theme is local to this room and browser. Their dice set is
 * saved to their account and travels with their rolls.
 */
export function AppearanceModal({
  roomTheme,
  themeNames,
  personalTheme,
  onChoose,
  onPreviewTheme,
  presentation,
  dice,
  onClose
}: {
  roomTheme: ThemeId;
  themeNames: Record<ThemeId, string>;
  personalTheme: ThemeId | undefined;
  onChoose: (theme: ThemeId | undefined) => void;
  onPreviewTheme: (theme: ThemeId | undefined) => void;
  presentation?: DicePresentationPolicy;
  dice?: {
    preferences?: DicePreferences;
    roomTheme: DiceThemeId;
    preview?: boolean;
    onChanged: (preferences: DicePreferences) => void;
  };
  onClose: () => void;
}) {
  const [savingDice, setSavingDice] = useState(false);
  const [diceError, setDiceError] = useState("");
  const [previewRoll, setPreviewRoll] = useState<AppearancePreview>();
  const previewDice = useMemo(() => standardDiceForPresentation(presentation), [presentation]);
  const showRoll = Boolean(previewRoll && previewDice.length);
  const dicePreferences = dice?.preferences ?? DEFAULT_DICE_PREFERENCES;
  const themes = ["room", ...THEME_IDS] as const;

  async function chooseDiceTheme(theme: (typeof themes)[number]) {
    if (!dice || savingDice || theme === dice.preferences?.theme) return;
    clearPreview();
    if (dice.preview) {
      dice.onChanged({ ...(dice.preferences ?? DEFAULT_DICE_PREFERENCES), theme });
      return;
    }
    setSavingDice(true);
    setDiceError("");
    try {
      const { preferences } = await api<{ preferences: DicePreferences }>("/api/me/dice", {
        method: "PATCH",
        body: JSON.stringify({ theme })
      });
      dice.onChanged(preferences);
    } catch (cause) {
      setDiceError((cause as Error).message);
    } finally {
      setSavingDice(false);
    }
  }

  function clearPreview() {
    if (!previewRoll) return;
    setPreviewRoll(undefined);
    onPreviewTheme(undefined);
  }

  return (
    <Modal
      title="Your view"
      onClose={() => {
        clearPreview();
        onClose();
      }}
      wide={showRoll}
    >
      <div className="appearance-settings">
        <div className={`appearance-chooser${showRoll ? " has-preview" : ""}`}>
          {showRoll && previewRoll && <AppearanceDicePreview preview={previewRoll} definitions={previewDice} />}
          <table className="appearance-themes">
            <thead>
              <tr>
                <th scope="col">Theme</th>
                <th scope="col">Room</th>
                {dice && <th scope="col">Dice</th>}
                <th scope="col">Preview</th>
              </tr>
            </thead>
            <tbody>
              {themes.map((theme) => {
                const swatchTheme = theme === "room" ? roomTheme : theme;
                const name = theme === "room" ? "Match the room" : themeNames[theme];
                return (
                  <tr key={theme}>
                    <th scope="row">
                      <span className={`appearance-theme-info${dice ? " with-die" : ""}`}>
                        <span className={`appearance-swatch theme-${swatchTheme}`} aria-hidden="true" />
                        {dice && (
                          <DiePreview
                            appearance={diceAppearance(
                              { ...dicePreferences, theme },
                              dice.roomTheme,
                              previewDice.length > 0
                            )}
                          />
                        )}
                        <span className="appearance-theme-name">
                          {name}
                          {theme === "room" && <small>{themeNames[roomTheme]}, chosen by the GM</small>}
                        </span>
                      </span>
                    </th>
                    <td>
                      <label className="appearance-theme-choice">
                        <input
                          type="radio"
                          name="appearance-room-theme"
                          aria-label={theme === "room" ? "Match the room appearance" : `${name} room theme`}
                          checked={(personalTheme ?? "room") === theme}
                          onChange={() => {
                            clearPreview();
                            onChoose(theme === "room" ? undefined : swatchTheme);
                          }}
                        />
                      </label>
                    </td>
                    {dice && (
                      <td>
                        <label className="appearance-theme-choice">
                          <input
                            type="radio"
                            name="appearance-dice-theme"
                            aria-label={theme === "room" ? "Use the room dice theme" : `${name} dice theme`}
                            checked={dicePreferences.theme === theme}
                            disabled={savingDice}
                            onChange={() => void chooseDiceTheme(theme)}
                          />
                        </label>
                      </td>
                    )}
                    <td className="appearance-preview-cell">
                      <button
                        type="button"
                        className={`appearance-preview-button${previewRoll?.name === name ? " active" : ""}`}
                        aria-label={`Preview ${name}`}
                        title={`Preview ${name}`}
                        onClick={() => {
                          onPreviewTheme(swatchTheme);
                          setPreviewRoll({
                            name,
                            appearance: diceAppearance(
                              { ...DEFAULT_DICE_PREFERENCES, theme },
                              dice?.roomTheme ?? roomTheme,
                              previewDice.length > 0
                            )
                          });
                        }}
                      >
                        <Eye size={18} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {dice && (
          <p className="appearance-dice-note">
            {dice.preview
              ? "Dice theme choices here apply only to this simulation."
              : "Your dice theme is saved to your account. Other players see it when you roll."}
          </p>
        )}
        {diceError && (
          <p className="form-error" role="alert">
            {diceError}
          </p>
        )}
      </div>
    </Modal>
  );
}

function DiePreview({ appearance }: { appearance: DiceAppearance }) {
  const textureStyle = diceTexturePreviewStyle(appearance.texture);
  if (textureStyle)
    return <span className="appearance-die appearance-die-textured" aria-hidden="true" style={textureStyle} />;
  return (
    <span
      className="appearance-die"
      aria-hidden="true"
      style={
        {
          "--die-body": appearance.body,
          "--die-ink": appearance.ink,
          "--die-accent": appearance.accent
        } as CSSProperties
      }
    >
      <span>20</span>
    </span>
  );
}
