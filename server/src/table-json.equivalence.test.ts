import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRollTables } from "@devils-toys/shared";
import { readSetJson } from "./table-json.js";
import { projectFile } from "./paths.js";
import { installToybox } from "./test-fixture.js";
import { parseSet, jsonTable } from "../../scripts/table-json-lib.js";
import { systemOrThrow } from "./systems.js";

installToybox();

/**
 * The committed table JSON has to say exactly what the parser reads out of the
 * Markdown beside it, or a system serves tables its own book does not have.
 *
 * This used to run over the three systems compiled into this repository. Each of
 * them now checks itself in its own CI, with `tables-md-to-json.ts --repo
 * --check`, which is the same comparison one level up — on the rendered file
 * rather than the parsed structure. What is left here is the fixture, which
 * keeps the property under test in this suite rather than only in other repos'.
 */
const comparable = (table: {
  id: string;
  name: string;
  section: string;
  category: string;
  dice: string;
  columns: readonly string[];
  tags: readonly string[];
  rows: readonly unknown[];
}) => ({
  id: table.id,
  name: table.name,
  section: table.section,
  category: table.category,
  dice: table.dice,
  columns: table.columns,
  tags: table.tags,
  rows: table.rows
});

describe("generated table JSON", () => {
  it("records the actual document when compiling a secondary source", () => {
    const system = {
      ...systemOrThrow("toybox"),
      gmOnlyHeadings: ["Director"],
      sourceDocuments: [
        { id: "first", markdownFile: "first.md", license: "CC0" },
        { id: "second", markdownFile: "second.md", license: "CC0" }
      ]
    };
    const markdown = "# Director\n\n## Encounters\n\n| d6 | Result |\n| --- | --- |\n| 1-6 | A visitor |\n";
    const parsed = parseSet(markdown, { setName: "Test", sourceDocument: "second.md", system });
    expect(parsed.sourceDocument).toBe("second.md");
    expect(parsed.tables[0].classification).toBe("gm");
    expect(parsed.tables[0].origin).toMatchObject({
      markdownFile: "second.md",
      headingPath: ["Director", "Encounters"]
    });
    expect(jsonTable(system, parseRollTables(markdown)[0]).origin?.markdownFile).toBe("first.md");
  });

  it("matches what the parser reads out of the rules Markdown", () => {
    const markdown = fs.readFileSync(projectFile("fixtures", "toybox", "rules", "Toybox.md"), "utf8");
    const parsed = parseRollTables(markdown, []);
    const stored = readSetJson("toybox", "toybox.json");

    expect(stored.tables).not.toHaveLength(0);
    expect(stored.tables.map(comparable)).toEqual(parsed.map(comparable));
  });
});
