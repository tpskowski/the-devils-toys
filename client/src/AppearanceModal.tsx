import { useMemo, useState, useSyncExternalStore } from "react";
import { Eye } from "lucide-react";
import {
  DEFAULT_DICE_PREFERENCES,
  THEME_IDS,
  DICE_THEMES,
  DICE_THEME_IDS,
  diceAppearance,
  builtInDiceForPresentation,
  type DicePresentationPolicy,
  type DicePreferences,
  type DiceThemeId,
  type ThemeId
} from "@devils-toys/shared";
import { api } from "./api";
import { Modal } from "./Modal";
import { ThemeInfo } from "./ThemeInfo";
import { AppearanceDicePreview, type AppearancePreview } from "./AppearanceDicePreview";

const desktopQuery = "(min-width: 760px)";
function subscribeDesktop(update: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}

type Collection = DicePreferences["theme"];
const themes = ["room", ...THEME_IDS] as const;
const collections: Collection[] = [...new Set<Collection>([...themes, ...DICE_THEME_IDS])];

function previewButton(label: string, active: boolean, onClick: () => void) {
  return (
    <button
      type="button"
      className={`appearance-preview-button${active ? " active" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
    >
      <Eye size={18} aria-hidden="true" />
    </button>
  );
}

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
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => false
  );
  const [themePreview, setThemePreview] = useState<Collection>();
  const [dicePreview, setDicePreview] = useState<{ id: Collection }>();
  const previewDice = useMemo(() => builtInDiceForPresentation(presentation), [presentation]);
  const canRoll = Boolean(dice && previewDice.length);
  const dicePreferences = dice?.preferences ?? DEFAULT_DICE_PREFERENCES;
  const diceDefault = dice?.roomTheme ?? roomTheme;
  const previewRoll = useMemo<AppearancePreview | undefined>(() => {
    if (!canRoll || (!desktop && !dicePreview)) return;
    const theme = dicePreview?.id ?? dicePreferences.theme;
    return {
      name: theme === "custom" ? "Custom colors" : DICE_THEMES[theme === "room" ? diceDefault : theme].name,
      appearance: diceAppearance({ ...dicePreferences, theme }, diceDefault)
    };
  }, [canRoll, desktop, dicePreview, dicePreferences, diceDefault]);
  const rows = !dice ? themes : dicePreferences.theme === "custom" ? [...collections, "custom" as const] : collections;

  async function chooseDiceTheme(theme: Collection) {
    if (!dice || savingDice || theme === dicePreferences.theme) return;
    setDicePreview(undefined);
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

  return (
    <Modal
      title="Your view"
      onClose={() => {
        onPreviewTheme(undefined);
        onClose();
      }}
      wide={Boolean(dice)}
    >
      <div className="appearance-settings">
        <div className={`appearance-chooser${previewRoll ? " has-preview" : ""}`}>
          {previewRoll && <AppearanceDicePreview preview={previewRoll} definitions={previewDice} />}
          <table className="appearance-themes">
            <thead>
              <tr>
                <th scope="col">Collection</th>
                <th scope="col">Theme</th>
                <th scope="col" aria-label="Preview theme">
                  <Eye size={16} aria-hidden="true" />
                </th>
                {dice && <th scope="col">Dice</th>}
                {canRoll && (
                  <th scope="col" aria-label="Preview dice">
                    <Eye size={16} aria-hidden="true" />
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((id) => {
                const theme = id === "room" ? roomTheme : THEME_IDS.find((theme) => theme === id);
                const name =
                  id === "room"
                    ? "Match the room"
                    : theme
                      ? themeNames[theme]
                      : id === "custom"
                        ? "Custom colors"
                        : DICE_THEMES[id].name;
                const diceLabel = id === "room" ? "Match theme" : id === "custom" ? name : DICE_THEMES[id].name;
                return (
                  <tr key={id}>
                    <th scope="row">
                      <ThemeInfo
                        theme={theme}
                        name={name}
                        appearance={dice && diceAppearance({ ...dicePreferences, theme: id }, diceDefault, canRoll)}
                        detail={
                          id === "room"
                            ? `${themeNames[roomTheme]}, chosen by the GM`
                            : !theme
                              ? "Dice only"
                              : undefined
                        }
                      />
                    </th>
                    <td>
                      {theme && (
                        <label className="appearance-theme-choice">
                          <input
                            type="radio"
                            name="appearance-room-theme"
                            aria-label={id === "room" ? "Match the room appearance" : `${name} room theme`}
                            checked={(personalTheme ?? "room") === id}
                            onChange={() => {
                              setThemePreview(undefined);
                              onPreviewTheme(undefined);
                              onChoose(id === "room" ? undefined : theme);
                            }}
                          />
                        </label>
                      )}
                    </td>
                    <td>
                      {theme &&
                        previewButton(`Preview ${name} theme`, themePreview === id, () => {
                          const next = themePreview === id ? undefined : id;
                          setThemePreview(next);
                          onPreviewTheme(next ? theme : undefined);
                        })}
                    </td>
                    {dice && (
                      <td>
                        <label className="appearance-theme-choice">
                          <input
                            type="radio"
                            name="appearance-dice-theme"
                            aria-label={id === "room" ? diceLabel : `${diceLabel} dice`}
                            checked={dicePreferences.theme === id}
                            disabled={savingDice}
                            onChange={() => void chooseDiceTheme(id)}
                          />
                        </label>
                      </td>
                    )}
                    {canRoll && (
                      <td>
                        {previewButton(`Preview ${diceLabel} dice`, dicePreview?.id === id, () =>
                          setDicePreview({ id })
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {dice && (
          <p className="appearance-dice-note">
            {dice.preview
              ? "Dice scheme choices here apply only to this simulation."
              : "Your dice scheme is saved to your account. Match theme follows the room’s dice setting. Other players see it when you roll."}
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
