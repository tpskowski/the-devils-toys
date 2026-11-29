import { describe, expect, it } from "vitest";
import { roomPath, roomSlugFromPath } from "./room-path";

describe("room addresses", () => {
  it("opens the exact named room, including a numbered duplicate or a Unicode name", () => {
    for (const slug of ["night-shift", "night-shift-2", "東京"]) {
      const path = roomPath({ slug });
      expect(roomSlugFromPath(new URL(path, "https://example.test").pathname)).toBe(slug);
      expect(roomSlugFromPath(path + "/")).toBe(slug);
    }
  });

  it("keeps unrelated paths separate and tolerates a malformed bookmark", () => {
    expect(roomSlugFromPath("/")).toBeUndefined();
    expect(roomSlugFromPath("/rules/toybox")).toBeUndefined();
    expect(roomSlugFromPath("/rooms/%")).toBe("");
  });
});
