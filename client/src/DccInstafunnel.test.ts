import { describe, expect, it } from "vitest";
import { decideFunnelDeaths } from "./DccInstafunnel";

describe("Instafunnel", () => {
  const messages = { monster: ["monster"], trap: ["trap"], event: ["event"] };
  it.each([
    [0, "monster"],
    [0.69999, "monster"],
    [0.7, "trap"],
    [0.84999, "trap"],
    [0.85, "event"],
    [0.99999, "event"]
  ])("assigns the correct death category at %s", (roll, message) => {
    const deaths = decideFunnelDeaths(messages, () => Number(roll));
    expect(deaths.map((death) => death.message)).toEqual([message, message, message]);
    expect(new Set(deaths.map((death) => death.card)).size).toBe(3);
    expect([0, 1, 2, 3].filter((card) => !deaths.some((death) => death.card === card))).toHaveLength(1);
  });
});
