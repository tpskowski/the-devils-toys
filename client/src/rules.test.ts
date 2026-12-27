import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isExternalMarkdownHref, RulesMarkdown } from "./RulesMarkdown";
import {
  extractRuleHeadings,
  extractRuleTocHeadings,
  findRuleAnchorId,
  findRuleExcerpt,
  filterRules,
  filterRuleReference,
  roomForRules,
  rulesAnchorPath,
  rulesPath,
  rulesSystemFromPath,
  stripMarkdownMetadata
} from "./rules";

it("keeps explicit rules links scoped to the requested room and system", () => {
  const rooms = [
    { id: 1, system: "cairn", archived: true },
    { id: 2, system: "cairn", archived: false },
    { id: 3, system: "monolith", archived: false }
  ];
  expect(roomForRules(rooms, "cairn", null)).toBe(rooms[1]);
  expect(roomForRules(rooms, "cairn", "1")).toBe(rooms[0]);
  expect(roomForRules(rooms, "cairn", "3")).toBeUndefined();
  expect(roomForRules(rooms, "cairn", "999")).toBeUndefined();
});

it("keeps the full reference's heading IDs when search removes earlier matches", () => {
  const markdown = "## Gear\n\nOrdinary items.\n\n## Gear\n\nSpecial equipment.";
  const visible = filterRuleReference(markdown, "Special equipment");
  expect(visible.headings).toEqual([{ level: 2, text: "Gear", id: "gear-2", line: 1 }]);
  const html = renderToStaticMarkup(
    createElement(RulesMarkdown, {
      ...visible,
      idPrefix: "standalone-rule"
    })
  );
  expect(html).toContain('id="standalone-rule-gear-2"');
  expect(html).not.toContain('id="standalone-rule-gear"');
});

const rulesWithMetadata = `---
title: Monolith
author: Adam Hensley
license: CC-BY-SA 4.0
---

# Monolith

Actual rules begin here.`;

const rules = `# Core rules
Roll a save when danger is unavoidable.

## Combat
Attacks automatically hit.

### Armor
Armor reduces incoming damage.

## Advancement
Characters improve through play.`;

describe("rules reference search", () => {
  it("returns the complete reference for an empty query", () => {
    expect(filterRules(rules, "  ")).toBe(rules);
  });

  it("searches both headings and section content without case sensitivity", () => {
    expect(filterRules(rules, "DAMAGE")).toContain("### Armor");
    expect(filterRules(rules, "DAMAGE")).not.toContain("## Advancement");
    expect(filterRules(rules, "combat")).toContain("## Combat");
  });

  it("returns an empty result when no role-appropriate section matches", () => {
    expect(filterRules(rules, "secret ritual")).toBe("");
  });

  it("removes document metadata before returning or searching rules", () => {
    expect(stripMarkdownMetadata(rulesWithMetadata)).toBe("# Monolith\n\nActual rules begin here.");
    expect(filterRules(rulesWithMetadata, "")).not.toContain("title: Monolith");
    expect(filterRules(rulesWithMetadata, "Adam Hensley")).toBe("");
  });

  it("does not remove ordinary horizontal rules inside the document", () => {
    const markdown = "# Rules\n\nOpening text.\n\n---\n\nClosing text.";

    expect(stripMarkdownMetadata(markdown)).toBe(markdown);
  });

  it("hides source page comments in the full reader and search while preserving rule anchors", () => {
    const markdown =
      "# Hunt\r\n\r\n<!-- PDF page 97; printed page 95 -->\r\n\r\n## Reactions\r\n\r\n<!-- PDF page 98 -->\r\n\r\nRoll a d6.";
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "standalone-rule" }));
    expect(html).not.toContain("PDF page");
    expect(html).toContain('id="standalone-rule-reactions"');
    expect(html).toContain("Roll a d6.");
    expect(filterRules(markdown, "PDF page")).toBe("");
    expect(findRuleAnchorId(markdown, "Roll a d6")).toBe("reactions");
  });

  it("keeps option and field guide provenance out of sheet help and search", () => {
    const markdown =
      "# Trope\n\n**Feats:** Unlimited Funds.\n\n<!-- source: superheroes; PDF page 59 -->\n\n# Guide\n\n<!-- Outgunned - Superheroes.pdf; PDF pages 59 -->\n\nChoose a Trope.";
    expect(findRuleExcerpt(markdown, "Trope")).toBe("# Trope\n\n**Feats:** Unlimited Funds.");
    expect(filterRules(markdown, "PDF page")).toBe("");
    expect(findRuleAnchorId(markdown, "Choose a Trope")).toBe("guide");
  });

  it("excludes multiline comments from search, excerpts and the outline without shifting duplicate anchors", () => {
    const markdown = [
      "## Travel",
      "<!-- draft only",
      "## Travel",
      "private note -->",
      "On foot.",
      "",
      "## Travel",
      "By boat. <!-- draft only -->"
    ].join("\r\n");
    expect(filterRules(markdown, "draft only")).toBe("");
    expect(findRuleExcerpt(markdown, "private note")).toBe("");
    expect(filterRuleReference(markdown, "").headings.map(({ id }) => id)).toEqual(["travel", "travel-2"]);
    const result = filterRuleReference(markdown, "boat");
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { ...result, idPrefix: "reader" }));
    expect(html).toContain('<h2 id="reader-travel-2">Travel</h2>');
    expect(html).toContain("By boat.");
    expect(html).not.toContain("draft only");
  });

  it("hides adjacent multiline comments in both the reader and search alongside literal code", () => {
    const markdown = [
      "## Travel",
      "<!-- first --> <!-- second",
      "hidden note --> **On foot.**",
      "",
      "Keep<!-- x --> <!-- y -->spacing.",
      "",
      "Use `<!-- literal -->`.",
      "",
      "```html",
      "<!-- fenced -->",
      "```"
    ].join("\n");
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "reader" }));
    expect(html).not.toContain("hidden note");
    expect(html).not.toContain("second");
    expect(html).toContain("<strong>On foot.</strong>");
    expect(html).toContain("Keep spacing.");
    expect(html).toContain("&lt;!-- literal --&gt;");
    expect(html).toContain("&lt;!-- fenced --&gt;");
    expect(filterRules(markdown, "hidden note")).toBe("");
    expect(findRuleExcerpt(markdown, "hidden note")).toBe("");
  });

  it("hides multiline comments separated by prose even when the page contains code", () => {
    const markdown = [
      "## Travel",
      "",
      "<!-- first -->On foot. <!-- draft",
      "hidden note --> **By boat.**",
      "",
      "Roll `d6`. Keep `<!-- example -->`.",
      "",
      "<!-- a --> `<!-- literal -->` or \\<!-- escaped --> <!-- next",
      "hidden note --> Done."
    ].join("\r\n");
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "reader" }));
    expect(html).not.toContain("hidden note");
    expect(html).toContain("On foot.");
    expect(html).toContain("<strong>By boat.</strong>");
    expect(html).toContain("<code>&lt;!-- example --&gt;</code>");
    expect(html).toContain("<code>&lt;!-- literal --&gt;</code>");
    expect(html).toContain("&lt;!-- escaped --&gt;");
    expect(html).toContain("Done.");
    expect(filterRules(markdown, "hidden note")).toBe("");
    expect(findRuleExcerpt(markdown, "hidden note")).toBe("");
  });

  it("keeps literal examples next to comments even when a hidden draft contains a fence", () => {
    const markdown = [
      "<!-- editor -->",
      "    <!-- indented literal -->",
      "",
      "<!-- first -->On foot. <!-- draft",
      "",
      "## Hidden heading",
      "```",
      "-->",
      "",
      "<!-- hidden note -->",
      "",
      "```html",
      "<!-- fenced literal -->",
      "```"
    ].join("\n");
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "reader" }));
    expect(html).toContain("<code>&lt;!-- indented literal --&gt;\n</code>");
    expect(html).toContain("&lt;!-- fenced literal --&gt;");
    expect(html).toContain("On foot.");
    expect(filterRules(markdown, "hidden")).toBe("");
    expect(filterRuleReference(markdown, "").headings).toEqual([]);
  });

  it("returns one best-matching section for an anchored rules preview", () => {
    expect(findRuleExcerpt(rules, "Armor")).toBe("### Armor\nArmor reduces incoming damage.");
    expect(findRuleExcerpt(rules, "damage")).toBe("### Armor\nArmor reduces incoming damage.");
  });

  it("returns no preview when an anchored rules query does not match", () => {
    expect(findRuleExcerpt(rules, "spellcasting")).toBe("");
  });

  it("resolves the previewed section to the heading id the full reference renders", () => {
    expect(findRuleAnchorId(rules, "Armor")).toBe("armor");
    expect(findRuleAnchorId(rules, "damage")).toBe("armor");
    expect(findRuleAnchorId(rules, "Advancement")).toBe("advancement");
  });

  it("links exact subsection queries without changing the parent excerpt", () => {
    const markdown = "### Travel\nPack first.\n#### **At Camp**\nSet up.\n#### On Watch\nStay alert.";
    expect(findRuleExcerpt(markdown, "At Camp")).toBe("#### **At Camp**\nSet up.");
    expect(findRuleAnchorId(markdown, "At Camp")).toBe("subsection--at-camp");
    expect(findRuleExcerpt(markdown, "Travel")).toBe(markdown);
  });

  it("keeps anchors aligned with duplicate heading ids and document metadata", () => {
    const duplicated = "# Combat\nOpening.\n\n## Combat\nA later section that mentions parrying.";

    expect(findRuleAnchorId(duplicated, "parrying")).toBe("combat-2");
    expect(findRuleAnchorId(rulesWithMetadata, "Monolith")).toBe("monolith");
  });

  it("returns no anchor when nothing matches", () => {
    expect(findRuleAnchorId(rules, "spellcasting")).toBe("");
    expect(findRuleAnchorId(rules, "  ")).toBe("");
  });
});
describe("rules reference headings", () => {
  it("preserves existing heading ids and keeps subsection ids stable in search results", () => {
    const markdown = "## Travel\n#### Camp\nFirst.\n### Camp\n#### Camp\nSecond.\n#### Camp 2";
    expect(extractRuleHeadings(markdown).map(({ id }) => id)).toEqual([
      "travel",
      "subsection--camp",
      "camp",
      "subsection--camp--2",
      "subsection--camp-2"
    ]);
    expect(findRuleAnchorId(markdown, "Camp")).toBe("camp");
    expect(filterRuleReference(markdown, "Second").headings).toContainEqual({
      level: 4,
      text: "Camp",
      id: "subsection--camp--2",
      line: 2
    });
  });

  it("extracts a stable outline from the visible Markdown", () => {
    expect(extractRuleHeadings(rules)).toEqual([
      { level: 1, text: "Core rules", id: "core-rules", line: 1 },
      { level: 2, text: "Combat", id: "combat", line: 4 },
      { level: 3, text: "Armor", id: "armor", line: 7 },
      { level: 2, text: "Advancement", id: "advancement", line: 10 }
    ]);
  });

  it("normalizes formatted headings and makes duplicate ids unique", () => {
    const headings = extractRuleHeadings("# **Moves & Saves**\n## [Moves & Saves](#moves)\n### R\u00e9sum\u00e9 ###");

    expect(headings.map(({ text, id }) => ({ text, id }))).toEqual([
      { text: "Moves & Saves", id: "moves-saves" },
      { text: "Moves & Saves", id: "moves-saves-2" },
      { text: "R\u00e9sum\u00e9", id: "resume" }
    ]);
  });

  it("limits the table of contents to level-one and level-two headings", () => {
    const headings = extractRuleTocHeadings(rules);

    expect(headings.map(({ text, level }) => ({ text, level }))).toEqual([
      { text: "Core rules", level: 1 },
      { text: "Combat", level: 2 },
      { text: "Advancement", level: 2 }
    ]);
  });
});

describe("rules Markdown rendering", () => {
  it("opens external links in a new tab and keeps relative links in the current tab", () => {
    const markdown = "[External](https://example.com) [Local](/roadmap)";
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));

    expect(html).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="/roadmap"');
    expect(html).not.toContain('href="/roadmap" target="_blank"');
    expect(isExternalMarkdownHref("https://example.com")).toBe(true);
    expect(isExternalMarkdownHref("/roadmap")).toBe(false);
  });

  it("rewrites Markdown fragments to the rendered heading id", () => {
    const markdown = "[Full credits](#credits--inspiration)\n\n# CREDITS & INSPIRATION";
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "standalone-rule" }));

    expect(html).toContain('href="#standalone-rule-credits-inspiration"');
    expect(html).toContain('<h1 id="standalone-rule-credits-inspiration">CREDITS &amp; INSPIRATION</h1>');
  });

  it("renders pipe tables as accessible, horizontally scrollable HTML tables", () => {
    const markdown = "| Result | Effect |\n| --- | --- |\n| 1 | Lost |\n| 2 | Safe |";
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));

    expect(html).toContain('class="markdown-table-scroll"');
    expect(html).toContain('role="region"');
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Result</th>");
    expect(html).toContain("<td>Lost</td>");
  });

  it("does not render YAML front matter passed directly to the rules renderer", () => {
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown: rulesWithMetadata, idPrefix: "rules" }));

    expect(html).not.toContain("title:");
    expect(html).not.toContain("author:");
    expect(html).toContain('<h1 id="rules-monolith">Monolith</h1>');
  });
});

describe("standalone rules routes", () => {
  it("builds per-system paths while retaining the authorizing room", () => {
    expect(rulesPath("cairn", 12)).toBe("/rules/cairn?room=12");
    expect(rulesPath("monolith")).toBe("/rules/monolith");
    expect(rulesPath("cwn", 7)).toBe("/rules/cwn?room=7");
  });

  it("recognizes a well-formed system id, including one this build has never heard of", () => {
    expect(rulesSystemFromPath("/rules/cairn")).toBe("cairn");
    expect(rulesSystemFromPath("/rules/monolith/")).toBe("monolith");
    expect(rulesSystemFromPath("/rules/cwn")).toBe("cwn");
    // An installed system. The browser cannot know what the server has, so the
    // route reads the id and lets the page report whatever the server says.
    expect(rulesSystemFromPath("/rules/monolith-2")).toBe("monolith-2");
  });

  it("rejects a path that is not a system address at all", () => {
    expect(rulesSystemFromPath("/rules/")).toBeNull();
    expect(rulesSystemFromPath("/rules/cairn/extra")).toBeNull();
    expect(rulesSystemFromPath("/rooms/cairn")).toBeNull();
    // Ill-formed ids: capitals, a leading digit, too short, and a path segment.
    expect(rulesSystemFromPath("/rules/Cairn")).toBeNull();
    expect(rulesSystemFromPath("/rules/9lives")).toBeNull();
    expect(rulesSystemFromPath("/rules/c")).toBeNull();
  });

  it("appends the standalone heading fragment when an anchor is known", () => {
    expect(rulesAnchorPath("monolith", 4, "corruption")).toBe("/rules/monolith?room=4#standalone-rule-corruption");
    expect(rulesAnchorPath("cairn", 4, "")).toBe("/rules/cairn?room=4");
  });
});
