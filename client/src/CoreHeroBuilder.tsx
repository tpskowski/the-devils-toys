import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  coreStartingScores,
  coreStartingSheet,
  type CoreHeroChoices,
  type CoreHeroCreation
} from "@devils-toys/shared";
import { Modal } from "./Modal";
import { clearWizardDraft, useLocalWizardExit, useWizardField } from "./WizardExit";
import { useHoverTip } from "./HoverTip";
import { coreHeroReviewRules, coreHeroRules, startingGearLabel } from "./core-hero-rules";
import "./CoreHeroWizard.css";

type Draft = CoreHeroChoices & { name: string };
const initial: Draft = {
  name: "",
  role: "",
  trope: "",
  tropeAttribute: "",
  age: "Adult",
  job: "",
  catchphrase: "",
  flaw: "",
  freeSkills: [],
  roleFeats: [],
  tropeFeat: "",
  gear: []
};
const steps = ["Rules", "Role", "Trope", "Identity", "Skills", "Feats", "Gear", "Review"] as const;
const headings = [
  "Rules in Brief",
  "Choose a Role",
  "Choose a Trope",
  "Define your Hero",
  "Add Skill points",
  "Choose starting Feats",
  "Pack starting gear",
  "Review your Hero"
];

const dicePips = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8]
};

function RollExample({ dice, label, match }: { dice: (keyof typeof dicePips)[]; label: string; match?: number }) {
  return (
    <figure className="core-wizard-roll-example">
      <div className="core-wizard-example-dice" role="img" aria-label={`Dice rolled: ${dice.join(", ")}`}>
        {dice.map((face, index) => (
          <span key={index} className="core-wizard-example-die" data-match={face === match || undefined}>
            {dicePips[face].map((pip) => (
              <span key={pip} style={{ gridRow: Math.floor(pip / 3) + 1, gridColumn: (pip % 3) + 1 }} />
            ))}
          </span>
        ))}
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function Grants({ items }: { items: string[] }) {
  return (
    <ul className="core-wizard-grants">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

function ReviewRule({ label, text }: { label: string; text: string }) {
  const tip = useHoverTip(text, 400);
  return (
    <>
      <button type="button" className="core-wizard-rule" {...tip.props} onClick={tip.show}>
        {label}
      </button>
      {tip.node}
    </>
  );
}

function ReviewGrants({ items }: { items: { label: string; text: string }[] }) {
  return (
    <ul className="core-wizard-grants core-wizard-review-grants">
      {items.map((item, index) => (
        <li key={index}>
          <ReviewRule {...item} />
        </li>
      ))}
    </ul>
  );
}

export function CoreHeroBuilder({
  draftKey,
  definition,
  rulesMarkdown,
  onCreate,
  onClose
}: {
  definition: CoreHeroCreation;
  draftKey?: string;
  rulesMarkdown: string;
  onCreate: (name: string, choices: CoreHeroChoices) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useWizardField<Draft>(draftKey, "hero", initial);
  const [step, setStep] = useWizardField(draftKey, "step", 0);
  const { requestExit, exitDialog } = useLocalWizardExit(draftKey, onClose);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const rules = useMemo(() => coreHeroRules(rulesMarkdown), [rulesMarkdown]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = heading.current;
    element?.focus({ preventScroll: true });
    element?.closest(".modal")?.scrollTo({ top: 0 });
  }, [step]);

  const role = definition.roles.find(({ id }) => id === draft.role);
  const trope = definition.tropes.find(({ id }) => id === draft.trope);
  const starting = coreStartingScores(definition, draft.role, draft.trope, draft.tropeAttribute);
  const roleAttribute = role?.attributes[0];
  const eligibleAttributes = (option: typeof trope, granted: string | undefined) =>
    definition.attributes.filter(({ key }) => option?.attributes.includes(key) && key !== granted);
  const featCount = draft.age === "Young" ? 1 : 2;
  const labelForAttribute = (id: string) => definition.attributes.find(({ key }) => key === id)?.label ?? id;
  const labelForSkill = (id: string) => definition.skills.find(({ key }) => key === id)?.label ?? id;
  const labelForFeat = (id: string) => definition.feats.find(({ catalogueId }) => catalogueId === id)?.title ?? id;
  const setChoice = (changes: Partial<Draft>) => {
    setError("");
    setDraft((current) => ({ ...current, ...changes }));
  };
  const selectRole = (selected: CoreHeroCreation["roles"][number]) => {
    const allowed = eligibleAttributes(trope, selected.attributes[0]);
    const keepTrope = allowed.length > 0;
    const tropeAttribute = allowed.some(({ key }) => key === draft.tropeAttribute)
      ? draft.tropeAttribute
      : allowed.length === 1
        ? allowed[0].key
        : "";
    setChoice({
      role: selected.id,
      trope: keepTrope ? draft.trope : "",
      tropeAttribute,
      tropeFeat: keepTrope ? draft.tropeFeat : "",
      freeSkills: [],
      roleFeats: [],
      oldFeat: undefined,
      gear: selected.gear.map(({ choices }) => ({ choice: choices.length === 1 ? 0 : -1 }))
    });
  };
  const selectTrope = (id: string, attribute: string) => {
    if (draft.trope === id) {
      setChoice({ tropeAttribute: attribute });
      return;
    }
    setChoice({ trope: id, tropeAttribute: attribute, freeSkills: [], tropeFeat: "", oldFeat: undefined });
  };
  const selectAge = (age: Draft["age"]) => {
    setChoice({
      age,
      roleFeats: draft.roleFeats
        .filter((id) => age !== "Young" || id !== definition.youngFeat)
        .slice(0, age === "Young" ? 1 : 2),
      tropeFeat: age === "Young" && draft.tropeFeat === definition.youngFeat ? "" : draft.tropeFeat,
      oldFeat: undefined,
      experience: age === "Old" ? draft.experience : undefined
    });
  };

  const gearComplete = role?.gear.every(({ choices }, index) => {
    const selected = draft.gear[index];
    const item = choices[selected?.choice ?? -1];
    return item && (!item.nameRequired || selected.name?.trim());
  });
  const ready = [
    true,
    Boolean(role),
    Boolean(trope && draft.tropeAttribute),
    Boolean(draft.name.trim()),
    draft.freeSkills.length === 2,
    draft.roleFeats.length === featCount && Boolean(draft.tropeFeat) && (draft.age !== "Old" || Boolean(draft.oldFeat)),
    Boolean(gearComplete)
  ];
  const firstIncomplete = ready.indexOf(false);
  const canGoForward = firstIncomplete === -1 || firstIncomplete > step;
  const { name, ...choices } = draft;
  let sheet: ReturnType<typeof coreStartingSheet> | undefined;
  let reviewError = "";
  if (steps[step] === "Review") {
    try {
      sheet = coreStartingSheet(definition, choices);
    } catch (cause) {
      reviewError = (cause as Error).message;
    }
  }

  function navigate(next: number) {
    setError("");
    setStep(next);
  }

  async function submit() {
    if (steps[step] !== "Review") {
      if (canGoForward) navigate(step + 1);
      return;
    }
    if (saving || !sheet || firstIncomplete !== -1) return;
    setSaving(true);
    setError("");
    try {
      await onCreate(name.trim(), choices);
      clearWizardDraft(draftKey);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function featChoices(
    label: string,
    options: string[],
    selected: string[],
    choose: (id: string) => void,
    unavailable: (id: string) => boolean
  ) {
    return (
      <fieldset className="core-wizard-feats">
        <legend>{label}</legend>
        {options.map((id) => {
          const title = labelForFeat(id);
          const isSelected = selected.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-label={title}
              aria-describedby={isSelected ? `core-wizard-feat-${id}` : undefined}
              aria-pressed={isSelected}
              disabled={!isSelected && unavailable(id)}
              onClick={() => choose(id)}
            >
              <strong>{title}</strong>
            </button>
          );
        })}
      </fieldset>
    );
  }
  const automaticFeats = draft.age === "Young" ? [definition.youngFeat] : [];
  let content: ReactNode;
  switch (steps[step]) {
    case "Rules":
      content = (
        <div className="core-wizard-rules-brief">
          <p>Outgunned is a cinematic action game. Your character will have 5 stats and 20 skills.</p>
          <p>
            When taking an action, you use a stat and a skill. For example, you might use <strong>Nerves</strong> and{" "}
            <strong>Drive</strong> to make a tight mountain turn at high speed. But what if your car’s steering went
            out? Then maybe it makes sense to use <strong>Brawn</strong> and <strong>Drive</strong>.
          </p>
          <p>
            Your values in these skills and attributes give you a pool of d6 dice to roll. Depending on the difficulty,
            you’re looking to roll pairs, triples, or quadruples. There are several ways to reroll some of these dice,
            at a cost.
          </p>
          <div className="core-wizard-roll-examples">
            <RollExample dice={[4, 4, 1, 2]} label="Basic success" match={4} />
            <RollExample dice={[1, 2, 4, 6]} label="Failure" />
          </div>
          <p>Your character will also have several feats which will make you better at more specific tasks.</p>
        </div>
      );
      break;
    case "Role":
      content = (
        <div className="core-wizard-role-layout">
          <fieldset className="core-wizard-roles">
            <legend>Core Roles</legend>
            {definition.roles.map((option) => (
              <label key={option.id}>
                <input
                  type="radio"
                  name="core-wizard-role"
                  checked={draft.role === option.id}
                  onChange={() => selectRole(option)}
                />
                <span>
                  <strong>{option.label}</strong>
                  <small>{labelForAttribute(option.attributes[0])} +1</small>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="core-wizard-details" aria-live="polite">
            {role ? (
              <>
                <h4>{role.label}</h4>
                <dl>
                  <dt>Attribute bonus</dt>
                  <dd>{labelForAttribute(role.attributes[0])} +1</dd>
                  <dt>Skills boosted by 1</dt>
                  <dd>
                    <Grants items={role.skills.map(labelForSkill)} />
                  </dd>
                  <dt>Available Role Feats</dt>
                  <dd>
                    <Grants items={role.feats.map(labelForFeat)} />
                  </dd>
                  <dt>Starting gear</dt>
                  <dd>
                    <Grants
                      items={role.gear.map(({ label, choices: gearOptions }) =>
                        gearOptions.length <= 3
                          ? gearOptions.map((option) => startingGearLabel(option.label)).join(" or ")
                          : startingGearLabel(label)
                      )}
                    />
                  </dd>
                </dl>
                {rules.summary(role.label) && <p>{rules.summary(role.label)}</p>}
              </>
            ) : (
              <p>Select a Role to see its Skill bonuses, available Feats, and starting gear.</p>
            )}
          </div>
        </div>
      );
      break;
    case "Trope":
      content = (
        <>
          <p className="core-wizard-hint">
            {role?.label} already grants {roleAttribute && labelForAttribute(roleAttribute)} +1. Choose a different
            Attribute for your Trope.
          </p>
          <ul className="core-wizard-tropes" aria-label="Core Tropes">
            {definition.tropes.map((option) => {
              const selected = draft.trope === option.id;
              return (
                <li key={option.id} className={selected ? "selected" : undefined}>
                  <fieldset>
                    <legend>{option.label}</legend>
                    <div className="core-wizard-trope-bonuses">
                      {option.attributes.map((key) => (
                        <button
                          key={key}
                          type="button"
                          disabled={key === roleAttribute}
                          aria-pressed={selected && draft.tropeAttribute === key}
                          onClick={() => selectTrope(option.id, key)}
                        >
                          {labelForAttribute(key)} +1
                        </button>
                      ))}
                    </div>
                    {selected && (
                      <dl className="core-wizard-trope-details">
                        <dt>Skills boosted by 1</dt>
                        <dd>
                          <Grants items={option.skills.map(labelForSkill)} />
                        </dd>
                        <dt>Available Trope Feats</dt>
                        <dd>
                          <Grants items={option.feats.map(labelForFeat)} />
                        </dd>
                      </dl>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ul>
        </>
      );
      break;
    case "Identity":
      content = (
        <div className="core-wizard-fields core-wizard-grid">
          <label className="core-wizard-field">
            Hero name
            <input
              required
              maxLength={80}
              value={draft.name}
              onChange={(event) => setChoice({ name: event.target.value })}
            />
          </label>
          <label className="core-wizard-field">
            Age
            <select value={draft.age} onChange={(event) => selectAge(event.target.value as Draft["age"])}>
              <option>Young</option>
              <option>Adult</option>
              <option>Old</option>
            </select>
          </label>
          <label className="core-wizard-field">
            Job
            <input maxLength={160} value={draft.job} onChange={(event) => setChoice({ job: event.target.value })} />
          </label>
          <label className="core-wizard-field">
            Catchphrase
            <input
              maxLength={240}
              value={draft.catchphrase}
              onChange={(event) => setChoice({ catchphrase: event.target.value })}
            />
          </label>
          <label className="core-wizard-field">
            Flaw
            <input maxLength={240} value={draft.flaw} onChange={(event) => setChoice({ flaw: event.target.value })} />
          </label>
          {draft.age === "Old" && (
            <label className="core-wizard-field">
              Starting Experience (optional)
              <input
                maxLength={160}
                value={draft.experience ?? ""}
                onChange={(event) => setChoice({ experience: event.target.value })}
              />
            </label>
          )}
        </div>
      );
      break;
    case "Skills":
      content = starting && (
        <>
          <div className="core-wizard-skill-hint">
            <p className="core-wizard-hint" aria-live="polite">
              {2 - draft.freeSkills.length} of 2 points remaining. Add points to any Skill up to a score of 3.
            </p>
            <button
              type="button"
              className="secondary-button"
              disabled={!draft.freeSkills.length}
              onClick={() => setChoice({ freeSkills: [] })}
            >
              Reset added points
            </button>
          </div>
          <ul className="core-wizard-scores">
            {definition.skills.map(({ key, label }) => {
              const allocated = draft.freeSkills.filter((id) => id === key).length;
              const score = starting.skills[key] + allocated;
              return (
                <li key={key}>
                  <span>{label}</span>
                  <strong aria-label={`${label} score ${score}`}>{score}</strong>
                  <button
                    type="button"
                    aria-label={`Add a point to ${label}`}
                    disabled={draft.freeSkills.length === 2 || score >= 3}
                    onClick={() => setChoice({ freeSkills: [...draft.freeSkills, key] })}
                  >
                    +
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      );
      break;
    case "Feats": {
      const selectedFeats = [...draft.roleFeats, draft.tropeFeat, draft.oldFeat, ...automaticFeats].filter(
        (id): id is string => Boolean(id)
      );
      content = role && trope && (
        <div className="core-wizard-fields">
          {featChoices(
            `Role Feats · ${draft.roleFeats.length} of ${featCount} chosen`,
            role.feats,
            draft.roleFeats,
            (id) =>
              setChoice({
                roleFeats: draft.roleFeats.includes(id)
                  ? draft.roleFeats.filter((feat) => feat !== id)
                  : [...draft.roleFeats, id]
              }),
            (id) =>
              draft.roleFeats.length >= featCount || [draft.tropeFeat, draft.oldFeat, ...automaticFeats].includes(id)
          )}
          {featChoices(
            "Trope Feat · Choose 1",
            trope.feats,
            [draft.tropeFeat],
            (id) => setChoice({ tropeFeat: draft.tropeFeat === id ? "" : id }),
            (id) => [...draft.roleFeats, draft.oldFeat, ...automaticFeats].includes(id)
          )}
          {draft.age === "Old" &&
            featChoices(
              "Extra Feat · Choose 1",
              [...new Set([...role.feats, ...trope.feats])],
              [draft.oldFeat ?? ""],
              (id) => setChoice({ oldFeat: draft.oldFeat === id ? undefined : id }),
              (id) => [...draft.roleFeats, draft.tropeFeat].includes(id)
            )}
          {selectedFeats.length > 0 && (
            <section
              className="core-wizard-details core-wizard-selected-feats"
              aria-label="Selected Feat rules"
              aria-live="polite"
            >
              <h4>Selected Feat rules</h4>
              {selectedFeats.map((id) => (
                <div key={id}>
                  <strong>{labelForFeat(id)}</strong>
                  <p id={`core-wizard-feat-${id}`}>{rules.feat(labelForFeat(id))}</p>
                  {automaticFeats.includes(id) && (
                    <p>Young Heroes gain this Feat automatically and start with 2 Adrenaline.</p>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      );
      break;
    }
    case "Gear":
      content = role && (
        <div className="core-wizard-fields">
          {role.gear.map(({ label, choices: gearOptions }, index) => {
            const selected = draft.gear[index];
            const item = gearOptions[selected?.choice ?? -1];
            const select = (entry: Draft["gear"][number]) =>
              setChoice({ gear: draft.gear.map((current, i) => (i === index ? entry : current)) });
            return (
              <div key={index} className="core-wizard-gear">
                {gearOptions.length === 1 ? (
                  <strong>{startingGearLabel(gearOptions[0].label)}</strong>
                ) : (
                  <label className="core-wizard-field">
                    {startingGearLabel(label)}
                    <select
                      required
                      value={(selected?.choice ?? -1) < 0 ? "" : selected.choice}
                      onChange={(event) =>
                        select({ choice: event.target.value === "" ? -1 : Number(event.target.value) })
                      }
                    >
                      <option value="">Choose gear</option>
                      {gearOptions.map((option, i) => (
                        <option key={i} value={i}>
                          {startingGearLabel(option.label)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {item?.nameRequired && (
                  <label className="core-wizard-field">
                    {item.rideSpeed === undefined ? "Item name" : "Ride name"}
                    <input
                      required
                      maxLength={120}
                      value={selected.name ?? ""}
                      onChange={(event) => select({ ...selected, name: event.target.value })}
                    />
                  </label>
                )}
                {item && (
                  <p className="core-wizard-hint">{rules.gear(selected.name?.trim() || item.label, item.rideSpeed)}</p>
                )}
              </div>
            );
          })}
        </div>
      );
      break;
    case "Review":
      if (sheet) {
        const scores: Record<string, unknown> = sheet;
        const spareMags =
          role?.gear.flatMap(({ choices }, index) => {
            const mag = choices[draft.gear[index].choice].mag;
            return mag ? [`1 Mag (${mag})`] : [];
          }) ?? [];
        const ride = typeof scores["ride.name"] === "string" ? scores["ride.name"] : "";
        const ageRule =
          draft.age === "Young"
            ? coreHeroReviewRules.young
            : draft.age === "Old"
              ? coreHeroReviewRules.old
              : coreHeroReviewRules.adult;
        content = (
          <div className="core-wizard-details">
            <h4>
              <ReviewRule label={name.trim()} text={coreHeroReviewRules.name} />
            </h4>
            <ReviewGrants
              items={[
                { label: draft.age, text: ageRule },
                ...(role
                  ? [
                      {
                        label: role.label,
                        text:
                          rules.summary(role.label) || "Your Role supplies starting bonuses, Feat choices, and gear."
                      }
                    ]
                  : []),
                ...(trope
                  ? [
                      {
                        label: trope.label,
                        text: rules.summary(trope.label) || "Your Trope supplies starting bonuses and one Feat."
                      }
                    ]
                  : [])
              ]}
            />
            <dl>
              {draft.job && (
                <>
                  <dt>Job</dt>
                  <dd>
                    <ReviewRule label={draft.job} text={coreHeroReviewRules.job} />
                  </dd>
                </>
              )}
              {draft.catchphrase && (
                <>
                  <dt>Catchphrase</dt>
                  <dd>
                    <ReviewRule label={draft.catchphrase} text={coreHeroReviewRules.catchphrase} />
                  </dd>
                </>
              )}
              {draft.flaw && (
                <>
                  <dt>Flaw</dt>
                  <dd>
                    <ReviewRule label={draft.flaw} text={coreHeroReviewRules.flaw} />
                  </dd>
                </>
              )}
              {draft.experience && (
                <>
                  <dt>Starting Experience</dt>
                  <dd>
                    <ReviewRule label={draft.experience} text={coreHeroReviewRules.experience} />
                  </dd>
                </>
              )}
              <dt>Attributes</dt>
              <dd>
                <ReviewGrants
                  items={definition.attributes.map(({ key, label }) => ({
                    label: `${label} ${scores[key]}`,
                    text: rules.attribute(label)
                  }))}
                />
              </dd>
              <dt>Skills above 1</dt>
              <dd>
                <ReviewGrants
                  items={definition.skills
                    .filter(({ key }) => Number(scores[key]) > 1)
                    .map(({ key, label }) => ({ label: `${label} ${scores[key]}`, text: rules.skill(label) }))}
                />
              </dd>
              <dt>Feats</dt>
              <dd>
                <ReviewGrants items={sheet.feats.map(({ title }) => ({ label: title, text: rules.feat(title) }))} />
              </dd>
              <dt>Gear</dt>
              <dd>
                <ReviewGrants
                  items={[...sheet.inventory, ...spareMags].map((label) => ({
                    label: startingGearLabel(label),
                    text: rules.gear(label)
                  }))}
                />
              </dd>
              {ride && (
                <>
                  <dt>Ride</dt>
                  <dd>
                    <ReviewRule
                      label={`${ride} · Speed ${scores["ride.speed"]}`}
                      text={rules.gear(ride, Number(scores["ride.speed"]))}
                    />
                  </dd>
                </>
              )}
              <dt>Starting resources</dt>
              <dd>
                <ReviewGrants
                  items={[
                    { label: `${sheet.adrenaline} Adrenaline`, text: coreHeroReviewRules.adrenaline },
                    { label: `${sheet.spotlight} Spotlight`, text: coreHeroReviewRules.spotlight },
                    { label: `${sheet.cash} Cash`, text: coreHeroReviewRules.cash },
                    {
                      label: `${sheet.lethalBullets} Lethal ${sheet.lethalBullets === 1 ? "Bullet" : "Bullets"}`,
                      text: coreHeroReviewRules.lethalBullets
                    }
                  ]}
                />
              </dd>
            </dl>
          </div>
        );
      }
      break;
  }

  const reviewing = steps[step] === "Review";
  return (
    <Modal
      title="Hero builder"
      onClose={() => {
        if (!saving) requestExit();
      }}
      wide
    >
      <form
        className="core-wizard"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <ol className="core-wizard-steps" aria-label="Character creation steps">
          {steps.map((label, index) => (
            <li key={label} aria-current={step === index ? "step" : undefined}>
              {index !== step ? (
                <button
                  type="button"
                  onClick={() => navigate(index)}
                  disabled={saving || (index > step && (index !== step + 1 || !canGoForward))}
                >
                  {label}
                </button>
              ) : (
                <span>{label}</span>
              )}
            </li>
          ))}
        </ol>
        <h3 tabIndex={-1} ref={heading}>
          {headings[step]}
        </h3>
        {content}
        {(error || reviewError) && (
          <p className="form-error" role="alert">
            {error || reviewError}
          </p>
        )}
        <div className="core-wizard-actions">
          {step > 0 && (
            <button type="button" className="secondary-button" disabled={saving} onClick={() => navigate(step - 1)}>
              Back
            </button>
          )}
          <button
            type="submit"
            className="primary-button"
            disabled={saving || (reviewing ? !sheet || firstIncomplete !== -1 : !canGoForward)}
          >
            {reviewing ? (saving ? "Creating…" : "Create Hero") : "Continue"}
          </button>
        </div>
      </form>
      {exitDialog}
    </Modal>
  );
}
