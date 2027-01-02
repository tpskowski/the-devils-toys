import { describe, expect, it, vi } from "vitest";
import { parseRollTables } from "@devils-toys/shared";
import { createEditor } from "./editor-engine";
import { applyTableEdit } from "./tables";

const markdown = "# Notes\n\n### Chooser\n|d6|Result|\n|---|---|\n|1-6|Rain|\n";
const [table] = parseRollTables(markdown);
const renamed = { ...table, name: "Wind" };
const expected = applyTableEdit(markdown, table.id, renamed);

describe("optional grid acceleration", () => {
  it("starts at most one download and never waits for it while applying a draft", async () => {
    const apply = vi.fn(() => expected);
    let ready!: () => void;
    const init = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const load = vi.fn(async () => ({ default: () => init, applyTableEdit: apply }));
    const editor = createEditor(load);
    editor.warm(1);
    expect(load).not.toHaveBeenCalled();
    const first = editor.warm(80);
    editor.warm(80);
    expect(load).toHaveBeenCalledTimes(1);
    expect(editor.apply(80, markdown, table.id, renamed)).toBe(expected);
    expect(apply).not.toHaveBeenCalled();
    ready();
    await first;
    expect(editor.apply(80, markdown, table.id, renamed)).toBe(expected);
    expect(apply).toHaveBeenCalledWith(markdown, table.id, JSON.stringify(renamed));
    const raw = markdown + "\ud800\n";
    expect(editor.apply(80, raw, table.id, renamed)).toBe(applyTableEdit(raw, table.id, renamed));
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it("keeps the source and the original errors on unavailable builds, fetch, init or runtime failures", async () => {
    const fail = () => {
      throw Error("unavailable");
    };
    for (const editor of [
      createEditor(),
      createEditor(async () => fail()),
      createEditor(async () => ({ default: async () => fail(), applyTableEdit: fail })),
      createEditor(async () => ({ default: async () => {}, applyTableEdit: fail }))
    ]) {
      await editor.warm(80);
      expect(editor.apply(80, markdown, table.id, renamed)).toBe(expected);
      expect(() => editor.apply(80, markdown, table.id, { ...renamed, rows: [] })).toThrow(/no longer parses/);
      expect(parseRollTables(markdown)).toEqual([table]);
    }
  });
});
