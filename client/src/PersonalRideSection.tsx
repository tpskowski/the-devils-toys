import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CarFront, ChevronDown } from "lucide-react";
import { coreRideArmorValues, hasCorePersonalRide, type CharacterSheetDefinition } from "@devils-toys/shared";
import "./PersonalRideSection.css";

const armorLostKey = "ride.armor-lost";
const armorCapacityKey = "ride.armor-capacity";

export function PersonalRideSection({
  section,
  sheet,
  onChange,
  editControl,
  rulesHelp
}: {
  section: CharacterSheetDefinition["sections"][number];
  sheet: Record<string, unknown>;
  onChange?: (key: string, value: unknown) => void;
  editControl?: ReactNode;
  rulesHelp?: (id: string, query: string) => ReactNode;
}) {
  const panelId = useId();
  const typePicker = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState<boolean>();
  const expanded =
    open ??
    hasCorePersonalRide(
      sheet,
      section.fields.map(({ key }) => key)
    );
  const types = section.fields.filter(({ key, kind }) => key.startsWith("ride.type.") && kind === "checkbox");
  const selectedTypes = types.filter(({ key }) => sheet[key] === true).map(({ label }) => label);
  const fields = section.fields.filter((field) => !types.includes(field));
  const typeRules = types.find(({ rulesQuery }) => rulesQuery)?.rulesQuery;
  const showTypePicker = expanded && Boolean(onChange) && types.length > 0;
  useEffect(() => {
    if (!showTypePicker) return;
    function closeOnOutsideClick(event: PointerEvent) {
      const picker = typePicker.current;
      if (picker?.open && event.target instanceof Node && !picker.contains(event.target)) picker.open = false;
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [showTypePicker]);
  const armor = fields.find(({ key }) => key === armorLostKey);
  const armorCapacity = fields.find(({ key }) => key === armorCapacityKey);
  const { lost, capacity } = coreRideArmorValues(sheet, "ride.");
  const validTrack =
    typeof lost === "number" &&
    Number.isInteger(lost) &&
    lost >= 0 &&
    typeof capacity === "number" &&
    Number.isInteger(capacity) &&
    capacity >= 1 &&
    lost <= capacity;
  const shownBoxes = validTrack ? Math.min(capacity, 12) : 0;

  return (
    <section className="personal-ride" data-section={section.id} aria-label={section.label}>
      <header className="personal-ride-header">
        <button
          type="button"
          className="personal-ride-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setOpen(!expanded)}
        >
          <ChevronDown aria-hidden="true" />
          {section.label}
        </button>
        {expanded && editControl}
      </header>
      <div className="personal-ride-fields" id={panelId} hidden={!expanded}>
        {expanded && (
          <>
            {types.length > 0 && (
              <div className="personal-ride-field" data-ride-field="type">
                <div className="personal-ride-label">
                  Ride type
                  {typeRules && rulesHelp?.("ride-types", typeRules)}
                </div>
                {onChange ? (
                  <details
                    ref={typePicker}
                    className="personal-ride-types"
                    onKeyDown={(event) => {
                      if (event.key !== "Escape" || !event.currentTarget.open) return;
                      event.preventDefault();
                      event.stopPropagation();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector("summary")?.focus();
                    }}
                  >
                    <summary>
                      <span>{selectedTypes.length ? selectedTypes.join(", ") : "Choose ride type"}</span>
                      <ChevronDown aria-hidden="true" />
                    </summary>
                    <div className="personal-ride-type-options" role="group" aria-label="Ride type">
                      {types.map(({ key, label }) => (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={sheet[key] === true}
                            onChange={(event) => onChange(key, event.currentTarget.checked)}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </details>
                ) : (
                  <span>{selectedTypes.length ? selectedTypes.join(", ") : "—"}</span>
                )}
              </div>
            )}
            {fields.map(({ key, label, kind, rulesQuery, placeholder }) => {
              if (armor && armorCapacity && key === armorCapacityKey) return null;
              if (armor && armorCapacity && key === armorLostKey) {
                return (
                  <div className="personal-ride-field" data-ride-field={key} key={key}>
                    <div className="personal-ride-label">
                      Armor
                      {rulesQuery && rulesHelp?.("ride-armor", rulesQuery)}
                    </div>
                    <div className="personal-ride-armor">
                      <span
                        className="personal-ride-armor-count"
                        aria-label={`${lost} of ${capacity} armor boxes filled`}
                      >
                        {String(lost)}/{String(capacity)}
                      </span>
                      <div className="personal-ride-armor-cars">
                        {Array.from({ length: shownBoxes }, (_, index) => {
                          const mark = index + 1;
                          const filled = typeof lost === "number" && mark <= lost;
                          return onChange && capacity === shownBoxes ? (
                            <button
                              type="button"
                              key={mark}
                              data-filled={filled || undefined}
                              aria-pressed={filled}
                              aria-label={`Armor box ${mark}`}
                              onClick={() => onChange(armorLostKey, lost === mark ? mark - 1 : mark)}
                            >
                              <CarFront aria-hidden="true" />
                            </button>
                          ) : (
                            <span key={mark} data-filled={filled || undefined}>
                              <CarFront aria-hidden="true" />
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    {!validTrack && <small>Armor damage must be between zero and the armor capacity.</small>}
                    {onChange && (
                      <div className="personal-ride-armor-settings">
                        <label>
                          Armor capacity
                          <input
                            className="personal-ride-number"
                            type="number"
                            min={1}
                            step={1}
                            value={String(sheet[armorCapacityKey] ?? "")}
                            placeholder={String(capacity)}
                            onChange={(event) =>
                              onChange(
                                armorCapacityKey,
                                event.currentTarget.value === "" ? null : event.currentTarget.valueAsNumber
                              )
                            }
                          />
                        </label>
                        {(!validTrack || capacity !== shownBoxes) && (
                          <label>
                            Armor boxes filled
                            <input
                              className="personal-ride-number"
                              type="number"
                              min={0}
                              step={1}
                              value={String(lost)}
                              onChange={(event) =>
                                onChange(
                                  armorLostKey,
                                  event.currentTarget.value === "" ? null : event.currentTarget.valueAsNumber
                                )
                              }
                            />
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                );
              }
              const fieldLabel =
                key === "ride.description"
                  ? "Model and description"
                  : key === "ride.speed" && label === "Starting chase Speed (Core)"
                    ? "Starting chase speed"
                    : label;
              const value = String(sheet[key] ?? "");
              const inputId = `${panelId}-${key}`;
              return (
                <div className="personal-ride-field" data-ride-field={key} key={key}>
                  <div className="personal-ride-label">
                    {onChange || kind === "number" ? (
                      <label htmlFor={inputId}>{fieldLabel}</label>
                    ) : (
                      <span>{fieldLabel}</span>
                    )}
                    {rulesQuery && rulesHelp?.(key, rulesQuery)}
                  </div>
                  {kind === "number" ? (
                    <input
                      id={inputId}
                      type="number"
                      className="personal-ride-number"
                      title={placeholder}
                      value={value}
                      readOnly={!onChange}
                      onChange={(event) =>
                        onChange?.(key, event.currentTarget.value === "" ? "" : event.currentTarget.valueAsNumber)
                      }
                    />
                  ) : onChange ? (
                    kind === "textarea" ? (
                      <textarea
                        id={inputId}
                        value={value}
                        placeholder={placeholder}
                        onChange={(event) => onChange(key, event.currentTarget.value)}
                      />
                    ) : kind === "checkbox" ? (
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={sheet[key] === true}
                        onChange={(event) => onChange(key, event.currentTarget.checked)}
                      />
                    ) : (
                      <input
                        id={inputId}
                        type="text"
                        value={value}
                        placeholder={placeholder}
                        onChange={(event) => onChange(key, event.currentTarget.value)}
                      />
                    )
                  ) : (
                    <span className="personal-ride-value">{value || "—"}</span>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
}
