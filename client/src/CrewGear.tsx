import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, CirclePlus, Pencil, Trash2, X } from "lucide-react";
import { slotWeapon, splitItemLabel, type CharacterItem, type CharacterListDefinition } from "@devils-toys/shared";
import { slotClassification } from "./character-items";
import { editGear, gearLimit, gearUses, maxGearUses, printedFlag, toggleGearUse } from "./crew-gear";
import "./CrewGear.css";

interface Props {
  children: ReactNode;
  sheet: Record<string, unknown>;
  list: CharacterListDefinition;
  items: readonly CharacterItem[];
  canEdit: boolean;
  help: ReactNode;
  mark: (index: number) => ReactNode;
  update: (changes: Record<string, unknown>) => void;
}

export function CrewGear(props: Props) {
  const { sheet, list, canEdit, update, mark, help } = props;
  const [editing, setEditing] = useState<number | "all">();
  return (
    <fieldset className="character-rule-fieldset folio-list" data-list="gear">
      <legend>
        <span className="character-legend-title">
          <span>{list.label}</span>
          {canEdit && (
            <button
              type="button"
              className="character-legend-add"
              aria-label="Edit gear"
              title="Edit gear"
              onClick={() => setEditing("all")}
            >
              <Pencil />
            </button>
          )}
        </span>
        <span className="folio-section-tools">{help}</span>
      </legend>
      {list.slots.map((slot, index) => {
        const { label, spent, visible, primary } = gearUses(sheet, index);
        const { name, spec, trailing } = splitItemLabel(label);
        const boxes =
          visible &&
          spent.map((checked, use) => (
            <input
              type="checkbox"
              key={use}
              disabled={!canEdit}
              checked={checked}
              data-crew-field={primary}
              aria-label={name + (spent.length === 1 ? " used" : " use " + (use + 1))}
              onChange={() => update(toggleGearUse(sheet, index, use))}
            />
          ));
        return (
          <div className="crew-gear-row" key={slot}>
            <span className="crew-gear-slot">{slot}</span>
            {label.trim() ? (
              <>
                <div>
                  <div className="crew-gear-name">
                    {spent.length === 1 && boxes}
                    <strong>{name || label}</strong>
                    {name && spec && <span>{spec}</span>}
                    {name && trailing}
                  </div>
                  {visible && spent.length > 1 && (
                    <div className="crew-gear-boxes">
                      {boxes}
                      <small>
                        {spent.filter(Boolean).length} / {spent.length} used
                      </small>
                    </div>
                  )}
                </div>
                {mark(index)}
              </>
            ) : (
              canEdit && (
                <button
                  type="button"
                  className="crew-gear-add"
                  onClick={() => setEditing(index)}
                  aria-label={"Add gear to slot " + slot}
                >
                  <CirclePlus size={18} /> Add gear
                </button>
              )
            )}
          </div>
        );
      })}
      {props.children}
      {canEdit && editing !== undefined && (
        <GearDialog {...props} editing={editing} close={() => setEditing(undefined)} />
      )}
    </fieldset>
  );
}

function GearDialog({
  sheet,
  list,
  items,
  update,
  editing,
  close
}: Props & { editing: number | "all"; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState(() =>
    list.slots.map((_, index) => {
      const { label, spent } = gearUses(sheet, index);
      const { name, spec, trailing } = splitItemLabel(label);
      const detail = slotWeapon(sheet, "gear", index);
      return {
        index,
        name,
        traits: detail?.traits?.join(", ") ?? spec,
        trailing,
        limit: String(spent.length || ""),
        damage: detail?.damage ?? "",
        range: detail?.range ?? "",
        notes: detail?.notes ?? "",
        weapon: slotClassification(label, sheet, list, index, items).weapon,
        changed: false
      };
    })
  );
  type Draft = (typeof drafts)[number];
  function change(index: number, patch: Partial<Draft>) {
    setDrafts((current) => current.map((row) => (row.index === index ? { ...row, ...patch, changed: true } : row)));
  }
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector("input")?.focus();
    return () => modal.close();
  }, []);
  const adding = editing !== "all";
  function save() {
    const edits = drafts
      .filter((row) => row.changed)
      .map(({ index, name, traits, trailing, limit, weapon, damage, range, notes }) => {
        const label = name.trim()
          ? [name.trim(), traits.trim() && "(" + traits.trim() + ")", trailing].filter(Boolean).join(" ")
          : "";
        return { index, label, weapon, limit: Number(limit), damage, range, notes };
      });
    if (edits.length) update(editGear(sheet, edits));
    close();
  }
  return createPortal(
    <dialog ref={dialog} className="crew-entry crew-gear-dialog" aria-labelledby="gear-dialog-title" onCancel={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          save();
        }}
      >
        <header>
          <h2 id="gear-dialog-title">{adding ? "Add gear" : "Edit gear"}</h2>
          <button type="button" aria-label="Close gear editor" onClick={close}>
            <X size={19} />
          </button>
        </header>
        <datalist id="crew-stock">
          {items.map((item) => (
            <option key={item.id} value={item.name}>
              {item.spec}
            </option>
          ))}
        </datalist>
        <div className="crew-gear-fields">
          {drafts.map(({ index, name, traits, weapon, limit, damage, range, notes }) => {
            if (adding && index !== editing) return null;
            const fixed = printedFlag(name);
            return (
              <div key={index} className="crew-gear-edit">
                <label>
                  Item {list.slots[index]}
                  <input
                    list="crew-stock"
                    required={adding}
                    maxLength={300}
                    pattern={adding ? ".*\\S.*" : undefined}
                    placeholder="Choose or type a name"
                    value={name}
                    onChange={(event) => {
                      const next = event.target.value;
                      const stock = items.find((item) => item.name.toLowerCase() === next.trim().toLowerCase());
                      const empty = {
                        traits: "",
                        trailing: "",
                        weapon: false,
                        limit: "",
                        damage: "",
                        range: "",
                        notes: ""
                      };
                      change(
                        index,
                        stock
                          ? {
                              ...empty,
                              name: stock.name,
                              traits: stock.spec,
                              weapon: stock.weapon,
                              limit: String(gearLimit(stock.label) || "")
                            }
                          : !next.trim() || printedFlag(name)
                            ? { ...empty, name: next }
                            : { name: next }
                      );
                    }}
                  />
                </label>
                <label>
                  Traits
                  <input
                    maxLength={500}
                    placeholder="e.g. silent, concealable"
                    value={traits}
                    onChange={(event) => change(index, { traits: event.target.value })}
                  />
                </label>
                <label>
                  Limited uses
                  <input
                    type="number"
                    min={0}
                    max={maxGearUses}
                    placeholder="Unlimited"
                    disabled={!!fixed}
                    value={fixed ? "1" : limit}
                    onChange={(event) => change(index, { limit: event.target.value })}
                  />
                </label>
                <label className="crew-gear-weapon">
                  <input
                    type="checkbox"
                    checked={weapon}
                    onChange={(event) => change(index, { weapon: event.target.checked })}
                  />{" "}
                  Weapon
                </label>
                {!adding && (
                  <button
                    type="button"
                    title="Clear item"
                    aria-label={"Clear item " + list.slots[index]}
                    onClick={() =>
                      change(index, {
                        name: "",
                        traits: "",
                        limit: "",
                        weapon: false,
                        trailing: "",
                        damage: "",
                        range: "",
                        notes: ""
                      })
                    }
                  >
                    <Trash2 size={17} />
                  </button>
                )}
                {weapon && (
                  <details>
                    <summary>Weapon details</summary>
                    <label>
                      Damage
                      <input value={damage} onChange={(event) => change(index, { damage: event.target.value })} />
                    </label>
                    <label>
                      Range
                      <input value={range} onChange={(event) => change(index, { range: event.target.value })} />
                    </label>
                    <label>
                      Notes
                      <input value={notes} onChange={(event) => change(index, { notes: event.target.value })} />
                    </label>
                  </details>
                )}
              </div>
            );
          })}
        </div>
        <footer>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit">
            <Check size={16} />
            {adding ? "Add gear" : "Save gear"}
          </button>
        </footer>
      </form>
    </dialog>,
    document.body
  );
}
