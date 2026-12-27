// Compare reader-facing text, live targets and all three portable target
// formats. The parser must preserve the exact original range in UTF-16 units.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import assert from "node:assert/strict";
import { wikiMentionSpans, plainWikiDirectives, WIKI_MENTION_KINDS } from "../../shared/src/wiki-markdown.ts";
import { campaignHeading, campaignWikiDirectives } from "../../server/src/campaign-wiki-mentions.ts";

const child = spawn(path.resolve(process.argv[2]), ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const close = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const formats = ["id", "slug", "path"];
let total = 0,
  live = 0,
  portable = 0;
async function compare(md) {
  const label = "Document " + ++total;
  child.stdin.write(JSON.stringify(["wiki.syntax", [md]]) + "\n");
  const reference = {
    live: wikiMentionSpans(md),
    text: plainWikiDirectives(md),
    heading: campaignHeading(md),
    ...Object.fromEntries(formats.map((k) => [k, campaignWikiDirectives(md, k)]))
  };
  const next = await lines.next();
  assert(!next.done, "Native runner exited at " + label);
  const response = JSON.parse(next.value);
  assert.equal(response.error, undefined, label);
  const value = response.value;
  for (const k of Object.keys(reference)) {
    if (!isDeepStrictEqual(reference[k], value[k])) {
      throw Error(
        label +
          " " +
          k +
          " mismatch for " +
          JSON.stringify(md).slice(0, 180) +
          ": " +
          JSON.stringify([reference[k], value[k]]).slice(0, 400)
      );
    }
  }
  live += value.live.length;
  for (const key of formats)
    for (const d of value[key]) {
      portable++;
      assert.equal(md.slice(d.start, d.end), d.source);
    }
}
const tick = String.fromCharCode(96),
  fence = tick.repeat(3);
try {
  for (const kind of [...WIKI_MENTION_KINDS, "note", "NPC"]) {
    for (const syntax of [
      "id=7",
      "slug=seven",
      'path="lore/A &amp; B.md"',
      "id=''",
      "id=7 extra=1",
      "#7",
      "id=8 id=7",
      "class=x",
      "path=a%20b",
      "id=abc/def"
    ]) {
      for (const label of [
        "fox",
        "a\\]b\\[c",
        "A &amp; &#x1F40A; &#93;",
        "line\r\nbreak",
        "**bold**",
        "",
        ":npc[N]{id=1}",
        "[link](here)"
      ]) {
        await compare("💡 é\r\n\r\n:" + kind + "[" + label + "]{" + syntax + "} after");
      }
    }
  }
  const mark = ":npc[Bear]{id=12}";
  for (const line of ["\n", "\r\n", "\r"]) {
    for (const doc of [
      "",
      mark,
      mark + " :page[⛵]{slug=boat}",
      "\\:npc[Bear]{id=12}",
      tick + mark + tick,
      "    " + mark,
      fence + "md\n" + mark + "\n" + fence,
      ":::wrap[Section]{state=hidden}\n# **Bold**\n\n" + mark + "\n:::",
      "::item[Gear]{id=1}",
      "> # Quote\n> " + mark,
      "![" + mark + "](here)",
      "[" + mark + "](here)",
      "<code>" + mark + "</code>",
      "<p>\n" + mark + "\n</p>",
      "<!-- " + mark + " -->",
      ":fake[" + mark + "]{extra=secret}",
      "### A  **long**  title: " + mark + " ###",
      "A &gt; B\n---\n" + mark,
      "##  " + "ä".repeat(180),
      "### " + tick + "first" + tick + " ![skip](x) [name](path) *and more* \n## second",
      "# \n## another",
      "# Unicode　spaces \ufeff and\ttabs\n",
      "Title\n===\n\n# secondary",
      "💡\n\n| A |\n|---|\n|:page[a]{slug=text}|\n",
      ":::one\n\n::two[more]{x=y}\n\nText " + mark + "\n\n:::",
      "Before " + mark + ' after :page[Lost]{path="a\\" b.md"}',
      "one\\\ntwo :npc[\\*\\[brackets\\]\\*]{id=77}",
      ("🏠" + mark + " ").repeat(160)
    ])
      await compare(doc.replaceAll("\n", line));
  }
  console.log("Compared", total, "Wiki documents with", live, "live mentions and", portable, "portable targets.");
} finally {
  child.stdin.end();
  await close;
}
