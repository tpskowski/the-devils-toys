import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { ChatMessage } from "@devils-toys/shared";
import { DccChatMercurial } from "./DccChatMercurial";

it("asks for a creature even when another creature has completed both saves", () => {
  const message: ChatMessage = {
    id: 3,
    roomId: 1,
    accountId: 1,
    username: "Player",
    displayName: "Hal",
    createdAt: "",
    kind: "roll",
    body: "Hal casts Cantrip → 12 · Success",
    detail: "Mercurial magic: Rain of frogs. Roll both saves.",
    dccCast: { characterId: 2, spell: "Cantrip", effects: [88], rolledSteps: ["0:0:imp"] }
  };
  const casters = [
    {
      id: 2,
      name: "Hal",
      ownerAccountId: 1,
      sheet: { class: "elf", spells: [{ title: "Cantrip", text: "Mercurial magic: 88" }] }
    }
  ];
  const card = (steps: string[]) =>
    renderToStaticMarkup(<DccChatMercurial message={message} casters={casters} completed={new Set(steps)} />);
  expect(card([])).toContain("Affected creature");
  expect(card(["0:1:imp"])).toContain("Affected creature");
  message.detail = "Mercurial magic: Siphon magic. Check for spell loss.";
  message.dccCast!.effects = [19];
  message.dccCast!.rolledSteps = ["0:0", "0:1"];
  casters[0].sheet.spells[0].text = "Mercurial magic: 19";
  expect(card([])).toBe("");
  message.dccCast!.rolledSteps = ["0:0"];
  expect(card([])).toContain("Affected caster has no eligible spell");
});
