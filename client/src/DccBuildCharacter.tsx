import { useRef, useState } from "react";
import { useWizardField } from "./WizardExit";
import {
  dccWallet,
  dccCopper,
  dccPurse,
  dccStartingStock,
  type FunnelRules,
  type CharacterItem
} from "@devils-toys/shared";
import { Modal } from "./Modal";
import { DccEquipmentBook } from "./DccEquipmentRules";
import { DccOccupationHelp } from "./DccOccupationHelp";
import { DccChoiceDialog } from "./DccChoiceDialog";

export function DccStartingLevel({
  onStart,
  onClose,
  busy,
  error,
  levelOne,
  levelTwo,
  levelZero
}: {
  onStart: (level: 0 | 1 | 2) => void;
  onClose: () => void;
  busy: boolean;
  error: string;
  levelZero: boolean;
  levelOne: boolean;
  levelTwo: boolean;
}) {
  const [level, setLevel] = useState<0 | 1 | 2>();
  return (
    <DccChoiceDialog<0 | 1 | 2>
      title="Choose a starting level"
      dismissLabel="Cancel"
      onDismiss={onClose}
      selected={level}
      onSelect={setLevel}
      onConfirm={onStart}
      busy={busy}
      options={[
        ...(levelZero
          ? [
              {
                value: 0 as const,
                label: "Level 0",
                description: "Start with an occupation and shop with your starting purse."
              }
            ]
          : []),
        {
          value: 1,
          label: "Level 1",
          disabled: !levelOne,
          description: levelOne
            ? "Advance from level 0 to level 1, then shop with your class’s starting gold."
            : "Install the DCC starting gold rules to build at level 1."
        },
        {
          value: 2,
          label: "Level 2",
          disabled: !levelTwo,
          description: levelTwo
            ? "Advance through levels 1 and 2 in order, then shop with your level 2 starting gold."
            : "Install the DCC level 2 starting gold rules to build at level 2."
        }
      ]}
    >
      {error && <p role="alert">{error}</p>}
    </DccChoiceDialog>
  );
}

export function DccOutfitter({
  draftKey,
  rules,
  initialName,
  shopping,
  sheet,
  catalogue,
  onFinish,
  onClose
}: {
  initialName: string;
  draftKey?: string;
  shopping?: "buy" | "add";
  rules: FunnelRules;
  sheet: Record<string, unknown>;
  catalogue: Record<string, CharacterItem[]>;
  onFinish: (name: string, purchases: Record<string, number>) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useWizardField(draftKey, "outfitName", initialName);
  const [purchases, setPurchases] = useWizardField<Record<string, number>>(draftKey, "purchases", {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const items = dccStartingStock(catalogue, rules);
  const query = search.trim().toLowerCase();
  const matches = items.filter((item) => (item.label + " " + item.category).toLowerCase().includes(query));
  const { copper: purse } = dccWallet(String(sheet.treasure ?? ""), rules);
  const spent = items.reduce((sum, item) => sum + (purchases[item.id] ?? 0) * dccCopper(item.cost, rules)!, 0);
  const remaining = (purse ?? 0) - spent;
  async function finish() {
    setBusy(true);
    setError("");
    try {
      await onFinish(name.trim(), purchases);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const adding = shopping === "add";
  const classShop = shopping || sheet.dccBuildLevel === 1 || sheet.dccBuildLevel === 2;
  const shop = (
    <>
      <label>
        Find equipment
        <input
          type="search"
          autoFocus={!classShop}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {!adding && (
        <p aria-live="polite">
          Remaining <strong>{dccPurse(remaining, rules)}</strong>
        </p>
      )}
      <div className="dcc-equipment-results">
        {Array.from(new Set(matches.map((item) => item.category))).map((category) => (
          <section key={category}>
            <h3>{category}</h3>
            {matches
              .filter((item) => item.category === category)
              .map((item) => (
                <div key={item.id} className="dcc-equipment-result">
                  <div className="dcc-equipment-item-label">
                    {item.label}
                    {!adding && ` · ${item.cost}`}
                    {purchases[item.id] ? ` · ×${purchases[item.id]}` : ""}
                    <DccEquipmentBook itemId={item.id} label={item.label} />
                  </div>
                  <button
                    type="button"
                    className="secondary-button"
                    aria-label={`Add one ${item.name}`}
                    disabled={busy || (!adding && dccCopper(item.cost, rules)! > remaining)}
                    onClick={() => setPurchases((old) => ({ ...old, [item.id]: (old[item.id] ?? 0) + 1 }))}
                  >
                    Add
                  </button>
                </div>
              ))}
          </section>
        ))}
        {!matches.length &&
          (items.length ? (
            <div>
              <p>No equipment matches “{search.trim()}”.</p>
              <button type="button" className="secondary-button" onClick={() => setSearch("")}>
                Show all equipment
              </button>
            </div>
          ) : (
            <p>No starting equipment is available to buy in this room.</p>
          ))}
      </div>
    </>
  );
  return (
    <Modal
      title={adding ? "Add possessions" : shopping ? "Equipment shop" : `Finish level ${sheet.level} character`}
      onClose={() => {
        if (!busy) onClose();
      }}
      showEyebrow={false}
    >
      <form
        className="dcc-build-form"
        onSubmit={(event) => {
          event.preventDefault();
          void finish();
        }}
      >
        {!shopping && (
          <>
            <label>
              Character name
              <input value={name} required maxLength={80} onChange={(event) => setName(event.target.value)} />
            </label>
            <div>
              <div className="dcc-occupation-with-book">
                <span>{String(sheet.occupation)}</span>
                <DccOccupationHelp occupation={sheet.occupation} descriptions={rules.occupationDescriptions} />
              </div>{" "}
              · {String(sheet.alignment)} · {String(sheet.hpMax)} HP
            </div>
            <h3>Starting equipment</h3>
            <p>{[sheet.weapons, sheet.armor, sheet.equipment].filter(Boolean).join(" · ")}</p>
            <p>
              Starting purse <strong>{String(sheet.treasure || dccPurse(0, rules))}</strong>
            </p>
          </>
        )}
        {classShop ? (
          <section className="dcc-starting-shop" aria-label={adding ? "Mundane equipment" : "Equipment shop"}>
            {!shopping && <h3>Equipment shop</h3>}
            {shop}
          </section>
        ) : (
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            aria-haspopup="dialog"
            onClick={() => {
              setSearch("");
              picker.current?.showModal();
            }}
          >
            Browse mundane equipment
          </button>
        )}
        {!adding && purse === undefined && (
          <p role="alert">The purse could not be read. Review the treasure on the sheet to buy equipment.</p>
        )}
        {items
          .filter((item) => purchases[item.id])
          .map((item) => (
            <div key={item.id} className="dcc-purchase">
              <span>
                {item.label} × {purchases[item.id]}
                {!adding && ` · ${dccPurse(purchases[item.id] * dccCopper(item.cost, rules)!, rules)}`}
              </span>
              <button
                className="secondary-button"
                type="button"
                disabled={busy}
                aria-label={`Remove one ${item.name}`}
                onClick={() =>
                  setPurchases((old) => {
                    const next = { ...old };
                    if (--next[item.id] === 0) delete next[item.id];
                    return next;
                  })
                }
              >
                Remove one
              </button>
            </div>
          ))}
        {!adding && purse !== undefined && (
          <p aria-live="polite">
            Remaining <strong>{dccPurse(remaining, rules)}</strong>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          className="primary-button"
          type="submit"
          disabled={
            busy || (adding ? !Object.keys(purchases).length : (shopping ? spent === 0 : !name.trim()) || remaining < 0)
          }
        >
          {adding
            ? "Add to possessions"
            : (shopping ? "Buy items" : "Finish character") +
              " (" +
              dccPurse(spent, rules).replace(/(\d) (?=[a-z])/gi, "$1") +
              ")"}
        </button>
      </form>
      {!classShop && (
        <dialog ref={picker} className="dcc-equipment-picker" aria-label="Mundane equipment">
          <header>
            <h2>Mundane equipment</h2>
            <button className="secondary-button" type="button" onClick={() => picker.current?.close()}>
              Done
            </button>
          </header>
          {shop}
        </dialog>
      )}
    </Modal>
  );
}
