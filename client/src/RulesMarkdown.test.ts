import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RulesMarkdown, rulesMarkdownPlugins } from "./RulesMarkdown";

it("hides comments without enabling HTML or dropping adjacent rules and table text", () => {
  const markdown = [
    "<!-- HIDDEN_AUDIT_COMMENT -->",
    "",
    "Roll <!-- a note -->**twice**<!-- another note -->.",
    "",
    "| Result |",
    "| --- |",
    "| Safe<!-- next-table: travel --> |",
    "",
    "<script>example()</script>"
  ].join("\n");
  const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));
  expect(html).not.toContain("HIDDEN_AUDIT_COMMENT");
  expect(html).toContain("Roll <strong>twice</strong>.");
  expect(html).toContain("<td>Safe</td>");
  expect(html).toContain("&lt;script&gt;example()&lt;/script&gt;");
  expect(html).not.toContain("<script>");
});

it("keeps literal comments in code, including examples of source page markers", () => {
  const markdown = [
    "Use `<!-- inline -->` or ``a ` <!-- longer -->``. <!-- hidden -->",
    "",
    "```html",
    "<!-- PDF page 97 -->",
    "```",
    "",
    "~~~",
    "<!-- fenced -->",
    "~~~",
    "",
    "    <!-- indented -->"
  ].join("\n");
  const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));
  expect(html).not.toContain("hidden");
  expect(html).toContain("<code>&lt;!-- inline --&gt;</code>");
  expect(html).toContain("<code>a ` &lt;!-- longer --&gt;</code>");
  expect(html).toContain("&lt;!-- PDF page 97 --&gt;");
  expect(html).toContain("<code>&lt;!-- fenced --&gt;\n</code>");
  expect(html).toContain("<code>&lt;!-- indented --&gt;\n</code>");
});

it("preserves inline code and escaped comment syntax following a block comment on the same line", () => {
  const markdown = "<!-- hidden --><!-- hidden --> `<!-- example -->` and \\<!-- escaped --> <!-- also hidden -->";
  const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));
  expect(html).not.toContain("hidden");
  expect(html).toContain("<code>&lt;!-- example --&gt;</code> and &lt;!-- escaped --&gt;");
});

it("renders generated table links as roll buttons only in a room", () => {
  const props = { markdown: "[Names](devils-table:toybox%2Fcore/names)", idPrefix: "rules" };
  const inRoom = renderToStaticMarkup(createElement(RulesMarkdown, { ...props, roomId: 1 }));
  expect(inRoom).toContain('class="rules-table-link"');
  expect(inRoom).toContain("Names</button>");
  const outsideRoom = renderToStaticMarkup(createElement(RulesMarkdown, props));
  expect(outsideRoom).not.toContain("rules-table-link");
  expect(outsideRoom).toContain("Names</span>");
});

it("renders subsection anchors and resolves Markdown links to them", () => {
  const markdown = "[At Camp](#at-camp)\n\n### Travel\n#### At Camp";
  const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "rules" }));
  expect(html).toContain('href="#rules-subsection--at-camp"');
  expect(html).toContain('<h4 id="rules-subsection--at-camp">At Camp</h4>');
});

describe("RulesMarkdown wiki grammar boundary", () => {
  it("leaves ordinary Markdown readers on GFM alone", () => {
    expect(rulesMarkdownPlugins(false)).toHaveLength(1);
  });

  it("only adds directive parsing and paragraph spacing for an opted-in wiki reader", () => {
    expect(rulesMarkdownPlugins(true)).toHaveLength(4);
  });

  it.each(["<br>", "<br />", "</br>"])(
    "renders Wiki %s breaks and blank paragraphs while keeping arbitrary HTML and code literal",
    (tag) => {
      const markdown = `First${tag}Second\n\n${tag}\n\nThird\n\n\`<br>\`\n\n<script>alert(1)</script>`;
      const html = renderToStaticMarkup(
        createElement(RulesMarkdown, { markdown, idPrefix: "wiki", wikiMentions: true })
      );
      expect(html).toContain("First<br/>");
      expect(html).toContain("<p></p>");
      expect(html).toContain("<code>&lt;br&gt;</code>");
      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
    }
  );

  it.each(["<br>", "<br />", "</br>"])("keeps %s breaks inside their Wiki table cells", (tag) => {
    const markdown = `| Note | Owner |\n| --- | --- |\n| First${tag}Second | Alice |`;
    const html = renderToStaticMarkup(createElement(RulesMarkdown, { markdown, idPrefix: "wiki", wikiMentions: true }));
    expect(html.match(/<tr>/g)).toHaveLength(2);
    expect(html).toContain("<td>First<br/>");
    expect(html).toContain("Second</td>");
    expect(html).toContain("<td>Alice</td>");
  });
});
