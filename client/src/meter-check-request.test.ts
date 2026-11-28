import { expect, it } from "vitest";
import type { CharacterSheetDefinition } from "@devils-toys/shared";
import { MeterCheckRequests, meterCheckCounts } from "./meter-check-request";

const context = { accountId: 1, roomId: 2, characterId: 3, fieldKey: "bullets" };

it("recovers a committed check after a lost response instead of rolling at the reloaded count", async () => {
  const requests = new MeterCheckRequests();
  let bullets = 2;
  const committed = new Map<string, number>();
  async function send(expectedCount: number, loseResponse = false) {
    const request = requests.get(context, expectedCount);
    if (!committed.has(request.requestId)) {
      expect(request.expectedCount).toBe(bullets);
      committed.set(request.requestId, ++bullets);
    }
    if (loseResponse) throw new Error("Response lost after commit");
    return committed.get(request.requestId);
  }
  await expect(send(bullets, true)).rejects.toThrow("Response lost");
  expect(bullets).toBe(3);
  // The reload sees three bullets, but recovery still sends the original two.
  expect(requests.get(context, bullets).expectedCount).toBe(2);
  await expect(send(bullets)).resolves.toBe(3);
  expect(committed.size).toBe(1);
  expect(bullets).toBe(3);
});

it("starts a fresh action only after the pending request is resolved or refused", () => {
  const requests = new MeterCheckRequests();
  const original = requests.get(context, 2);
  requests.clear(context);
  const next = requests.get(context, 3);
  expect(next.requestId).not.toBe(original.requestId);
  expect(next.expectedCount).toBe(3);
});

it("keeps requests separate for accounts, rooms, characters and fields", () => {
  const requests = new MeterCheckRequests();
  const original = requests.get(context, 2);
  for (const changed of [{ accountId: 4 }, { roomId: 4 }, { characterId: 4 }, { fieldKey: "other" }])
    expect(requests.get({ ...context, ...changed }, 2).requestId).not.toBe(original.requestId);
});

it("sends the loaded counter values as the save baseline, including an unset counter", () => {
  const meter = {
    max: 6,
    shape: "circle" as const,
    check: {
      label: "Check",
      sides: 6,
      successLabel: "Success",
      failureLabel: "Failure",
      successSound: "yes",
      failureSound: "no"
    }
  };
  const definition: CharacterSheetDefinition = {
    sections: [
      {
        id: "test",
        label: "Test",
        fields: [
          { key: "bullets", label: "Bullets", kind: "number", meter },
          { key: "unset", label: "Unset", kind: "number", meter },
          { key: "notes", label: "Notes", kind: "text" }
        ]
      }
    ],
    lists: []
  };
  expect(meterCheckCounts(definition, { bullets: 2, notes: "Old" })).toEqual({ bullets: 2, unset: null });
});
