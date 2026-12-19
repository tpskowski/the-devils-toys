import { useState, useRef, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plus, Pencil, Check } from "lucide-react";
import {
  lightweightWeapon,
  catalogGear,
  newGear,
  validInventory,
  replaceGear,
  gearLabel,
  type GearItem,
  type GearWeapon,
  type DccAdvancement,
  type CharacterItem
} from "@devils-toys/shared";
import { DccEquipmentBook } from "./DccEquipmentRules";
import "./DccInventory.css";

const signed = (n: number) => (n > 0 ? "+" + n : String(n));
const names = { weapon: "weapon", armor: "armor", item: "item", legacy: "legacy note" };

function GearEditor({
  initial,
  adding,
  stock,
  rules,
  close,
  save,
  remove
}: {
  initial: GearItem;
  adding: boolean;
  stock: CharacterItem[];
  rules: DccAdvancement;
  close: () => void;
  save: (item: GearItem) => void;
  remove: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [item, setItem] = useState(initial);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const change = (patch: Partial<GearItem>) => setItem({ ...item, ...patch } as GearItem);
  const options = stock.filter((i) => catalogGear(i, rules, "option").kind === item.kind);
  const valid = validInventory([item]);
  function number(label: string, key: "quantity" | "attack" | "extraDamage" | "ac" | "speed" | "penalty") {
    const value = Number(Reflect.get(item, key));
    return (
      <label>
        {label}
        <input
          type="number"
          step="1"
          required
          min={key === "quantity" ? 1 : -100}
          max={key === "quantity" ? undefined : 100}
          value={Number.isNaN(value) ? "" : value}
          onChange={(e) => change({ [key]: e.target.valueAsNumber })}
        />
      </label>
    );
  }
  const title = (adding ? "Add " : "Edit ") + names[item.kind];
  return createPortal(
    <dialog
      className="dcc-gear-editor"
      ref={ref}
      aria-label={title}
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (valid && !confirm) save({ ...item, name: item.name.trim() });
        }}
      >
        <h3>{title}</h3>
        {adding && (
          <label className="full">
            Start from
            <select
              value={item.source ?? ""}
              onChange={(e) => {
                const entry = stock.find((i) => i.id === e.target.value);
                setItem(entry ? catalogGear(entry, rules, item.id) : initial);
              }}
            >
              <option value="">Custom {names[item.kind]}</option>
              {options.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {item.kind === "legacy" && (
          <button
            className="secondary-button full"
            type="button"
            onClick={() =>
              setItem({
                ...newGear(item.name === "weapons" ? "weapon" : item.name === "armor" ? "armor" : "item", item.id),
                ...(item.name === "armor" && { equipped: true, totalsIncluded: true }),
                notes: item.notes
              })
            }
          >
            Convert to item and keep original notes
          </button>
        )}
        {item.kind !== "legacy" && (
          <>
            <label>
              Name
              <input required maxLength={300} value={item.name} onChange={(e) => change({ name: e.target.value })} />
            </label>
            {number("Quantity", "quantity")}
          </>
        )}
        {item.kind === "weapon" && (
          <>
            <label>
              Damage
              <input
                required
                placeholder="1d8"
                value={item.damage}
                onChange={(e) => change({ damage: e.target.value.trim() })}
              />
            </label>
            <label>
              Attack type
              <select value={item.mode} onChange={(e) => change({ mode: e.target.value as GearWeapon["mode"] })}>
                <option value="melee">Melee</option>
                <option value="missile">Missile</option>
              </select>
            </label>
            {number("Extra attack bonus", "attack")}
            {number("Extra damage bonus", "extraDamage")}
            <label>
              Training
              <select
                value={item.training}
                onChange={(e) => change({ training: e.target.value as GearWeapon["training"] })}
              >
                <option value="auto">Use sheet training</option>
                <option value="trained">Trained</option>
                <option value="untrained">Untrained</option>
              </select>
            </label>
            <label>
              Backstab damage
              <input
                placeholder="Optional"
                value={item.backstab}
                onChange={(e) => change({ backstab: e.target.value.trim() })}
              />
            </label>
            <label className="tick">
              <input
                type="checkbox"
                checked={item.twoHanded}
                onChange={(e) => change({ twoHanded: e.target.checked })}
              />
              Two-handed
            </label>
            {rules.combat?.twoWeaponFighting && !item.twoHanded && (
              <label className="tick">
                <input
                  type="checkbox"
                  checked={lightweightWeapon(rules.combat, item.name, item.lightweight)}
                  onChange={(e) => change({ lightweight: e.target.checked })}
                />
                Lightweight (off hand)
              </label>
            )}
            <label className="tick">
              <input
                type="checkbox"
                checked={item.closeStrength}
                onChange={(e) => change({ closeStrength: e.target.checked })}
              />
              Strength at close range
            </label>
            <small className="full">
              Sheet bonuses and any class bonus die apply automatically. Enter only this weapon’s extra bonuses.
            </small>
          </>
        )}
        {item.kind === "armor" && (
          <>
            {initial.kind === "legacy" && (
              <label className="tick full">
                <input
                  type="checkbox"
                  checked={!!item.totalsIncluded}
                  onChange={(e) => change({ totalsIncluded: e.target.checked })}
                />
                My sheet already includes this armor’s AC and speed changes
              </label>
            )}
            {number("AC bonus", "ac")}
            {number("Check penalty", "penalty")}
            {number("Speed change (ft)", "speed")}
            <label>
              Fumble die
              <input
                required
                placeholder="1d8"
                value={item.fumble}
                onChange={(e) => change({ fumble: e.target.value.trim() })}
              />
            </label>
            <label className="tick">
              <input type="checkbox" checked={item.shield} onChange={(e) => change({ shield: e.target.checked })} />
              Shield
            </label>
            <label className="tick">
              <input type="checkbox" checked={item.equipped} onChange={(e) => change({ equipped: e.target.checked })} />
              Equipped
            </label>
            {item.equipped && (
              <small className="full">
                Replaces the worn {item.shield ? "shield" : "armor"}. Use negative values for penalties.
              </small>
            )}
          </>
        )}
        <label className="full">
          {item.kind === "legacy" ? "Original " + item.name + " text" : "Notes"}
          <textarea rows={3} value={item.notes} onChange={(e) => change({ notes: e.target.value })} />
        </label>
        {!valid && item.name.trim() && (
          <small role="alert" className="full">
            Check the dice and numbers. Use damage such as 1d8 or 1d6+1 and whole numbers for bonuses.
          </small>
        )}
        <footer className="full">
          {!adding && (
            <button
              type="button"
              className="secondary-button remove"
              onClick={() => (confirm ? remove() : setConfirm(true))}
            >
              {confirm ? "Confirm removal" : "Remove"}
            </button>
          )}
          <button type="button" className="secondary-button" onClick={() => (confirm ? setConfirm(false) : close())}>
            Cancel
          </button>
          {!confirm && (
            <button type="submit" className="primary-button" disabled={!valid}>
              {adding ? "Add" : "Save"}
            </button>
          )}
        </footer>
      </form>
    </dialog>,
    document.body
  );
}

export function DccGearList({
  field,
  rows,
  stock = [],
  rules,
  onChange,
  granted,
  attack
}: {
  field: string;
  rows: GearItem[];
  stock?: CharacterItem[];
  rules?: DccAdvancement;
  onChange?: (items: GearItem[]) => void;
  granted?: ReturnType<typeof import("@devils-toys/shared").equipmentAttack>;
  attack?: (item: GearWeapon, rule?: NonNullable<typeof granted>["rule"]) => ReactNode;
}) {
  const [edit, setEdit] = useState<GearItem>();
  const kind = field === "weapons" ? "weapon" : field === "armor" ? "armor" : "item";
  const visible = rows.filter((i) => i.kind === kind || (i.kind === "legacy" && i.name === field));
  function save(item: GearItem) {
    onChange?.(replaceGear(rows, item));
    setEdit(undefined);
  }
  return (
    <div className="dcc-gear-list">
      {!visible.length && !onChange && "—"}
      {visible.map((item) => (
        <div key={item.id} className="dcc-gear-row">
          <div>
            {item.kind === "legacy" ? (
              <small>Legacy notes · {names[kind]}</small>
            ) : (
              <>
                <span>{item.kind === "weapon" ? gearLabel({ ...item, backstab: "" }) : gearLabel(item)}</span>
                {item.source && <DccEquipmentBook itemId={item.source} label={item.name} />}
                {item.kind === "weapon" && (
                  <small>
                    {[
                      item.training !== "auto" && item.training,
                      item.mode,
                      item.twoHanded && "two-handed",
                      item.attack && signed(item.attack) + " attack",
                      item.extraDamage && signed(item.extraDamage) + " damage"
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
                {item.kind === "armor" && (
                  <small>
                    {signed(item.ac)} AC · {signed(item.penalty)} checks · {signed(item.speed)} ft · {item.fumble}{" "}
                    fumble
                  </small>
                )}
              </>
            )}
            {item.notes && <small className="gear-notes">{item.notes}</small>}
          </div>
          {item.kind === "weapon" && attack?.(item)}
          {item.kind === "armor" && granted?.item.id === item.id && attack?.(granted.item, granted.rule)}
          {item.kind === "armor" &&
            (onChange ? (
              <button
                type="button"
                className="secondary-button"
                aria-pressed={item.equipped}
                aria-label={(item.equipped ? "Unequip " : "Equip ") + item.name}
                onClick={() => save({ ...item, equipped: !item.equipped })}
              >
                {item.equipped ? (
                  <>
                    <Check size={13} /> Worn
                  </>
                ) : (
                  "Equip"
                )}
              </button>
            ) : (
              <small>{item.equipped ? "Worn" : "Carried"}</small>
            ))}
          {onChange && (
            <button
              type="button"
              className="gear-action"
              aria-label={"Edit " + item.name}
              onClick={() => setEdit(item)}
            >
              <Pencil size={14} />
            </button>
          )}
        </div>
      ))}
      {onChange && (
        <button type="button" className="gear-action" onClick={() => setEdit(newGear(kind, crypto.randomUUID()))}>
          <Plus size={14} /> Add {names[kind]}
        </button>
      )}
      {edit && rules && onChange && (
        <GearEditor
          initial={edit}
          adding={!rows.some((i) => i.id === edit.id)}
          rules={rules}
          stock={stock}
          close={() => setEdit(undefined)}
          save={save}
          remove={() => {
            onChange(rows.filter((i) => i.id !== edit.id));
            setEdit(undefined);
          }}
        />
      )}
    </div>
  );
}
