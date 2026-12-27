// The parser compartment has no SQL, filesystem, network or message bindings.
import "./css.js";
import "./markdown.js";

import { classifyItem } from "@devils-toys/shared";
globalThis.classify = (inputs) => JSON.stringify(inputs.map(classifyItem));

import { weaponsInHand, itemRange, classifyItem as classifyWeapon, splitItemLabel } from "@devils-toys/shared";
globalThis.encounterHeld = ({ list, sheet }) => JSON.stringify(weaponsInHand(sheet, list));
globalThis.encounterAttack = ({ attacks, bare, weaponRange }) => {
  const { name, spec, trailing } = splitItemLabel(attacks);
  return JSON.stringify(
    spec
      ? classifyWeapon({ name, spec, detail: trailing, weaponRange })
      : { range: itemRange({ name: bare }, weaponRange) }
  );
};
