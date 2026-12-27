import { isSystemId, type RoomSummary, type SystemId } from "@devils-toys/shared";
import type { Nodes, PhrasingContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { previewSelection } from "./player-preview";

const rulesParser = unified().use(remarkParse).use(remarkGfm);
const comment = /<!--[\s\S]*?-->/g;
let lastReference: { source: string; visible: string } | undefined;

function ruleCodeRanges(source: string, from = 0) {
  const code: { start: number; end: number }[] = [];
  function visit(node: Nodes | PhrasingContent, offset: number) {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (node.type === "code" || node.type === "inlineCode") {
      if (start !== undefined && end !== undefined) code.push({ start: start + offset, end: end + offset });
    } else if (offset === from && node.type === "html" && node.value.startsWith("<!--")) {
      // A block comment owns the rest of its closing line. Parse trailing
      // examples with a one-character prefix to force inline Markdown.
      if (start === undefined || end === undefined) return;
      const close = source.indexOf("-->", offset + start + 4);
      if (close < 0) return;
      const tailStart = close + 3;
      const tail = source.slice(tailStart, offset + end);
      if (tail.includes("`") && tail.includes("<!--")) visit(rulesParser.parse("." + tail), tailStart - 1);
    } else if ("children" in node) {
      for (const child of node.children) visit(child, offset);
    }
  }
  visit(rulesParser.parse(source.slice(from)), from);
  return code;
}

function stripRuleComments(source: string): string {
  if (!source.includes("<!--")) return source;
  if (lastReference?.source === source) return lastReference.visible;
  // Large imported books often have a source note on every page. When there
  // are no possible code delimiters, indents or escapes, skip a second parse.
  if (!/[`\\\t]|~~~| {4}/.test(source)) return source.replace(comment, "");

  // Comment boundaries can cross paragraphs, headings or table cells. Find
  // them in the complete source, skipping code and escaped opening markers.
  let code = ruleCodeRanges(source);
  let visible = "";
  let cursor = 0;
  let range = 0;
  let start = source.indexOf("<!--");
  while (start !== -1) {
    while (range < code.length && code[range].end <= start) range++;
    if (range < code.length && code[range].start <= start) {
      start = source.indexOf("<!--", code[range].end);
      continue;
    }
    let prefix = start;
    while (prefix > 0 && source[prefix - 1] === "\\") prefix--;
    if ((start - prefix) % 2) {
      start = source.indexOf("<!--", start + 4);
      continue;
    }
    const end = source.indexOf("-->", start + 4);
    if (end < 0) break;
    visible += source.slice(cursor, start);
    cursor = end + 3;
    // If a fence opened inside this comment, it cannot protect anything
    // beyond the comment. Resume parsing with that opener out of scope.
    while (range < code.length && code[range].end <= cursor) range++;
    if (range < code.length && code[range].start < cursor) {
      code = ruleCodeRanges(source, cursor);
      range = 0;
    }
    start = source.indexOf("<!--", cursor);
  }
  visible += source.slice(cursor);
  // Search and sheet excerpts repeatedly query the same book. Keep only the
  // last result, never the parser's tree or a history of documents.
  lastReference = { source, visible };
  return visible;
}

export function stripMarkdownMetadata(markdown: string) {
  const withoutBom = markdown.replace(/^\uFEFF/, "");
  const frontMatter = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(withoutBom);

  const body = frontMatter ? withoutBom.slice(frontMatter[0].length).replace(/^(?:\r?\n)+/, "") : withoutBom;
  return stripRuleComments(body);
}

export function filterRules(markdown: string, query: string) {
  return filterRuleReference(markdown, query).markdown;
}

export function filterRuleReference(markdown: string, query: string) {
  const visibleMarkdown = stripMarkdownMetadata(markdown);
  const headings = extractRuleHeadings(visibleMarkdown);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return { markdown: visibleMarkdown, headings };

  const sections = ruleSections(visibleMarkdown).filter(({ text }) =>
    text.toLocaleLowerCase().includes(normalizedQuery)
  );
  const originalByLine = new Map(headings.map((heading) => [heading.line, heading]));
  const filteredHeadings: RuleHeading[] = [];
  let line = 1;
  for (const section of sections) {
    const count = section.text.split("\n").length;
    for (let offset = 0; offset < count; offset++) {
      const heading = originalByLine.get(section.startLine + offset);
      if (heading) filteredHeadings.push({ ...heading, line: line + offset });
    }
    line += count;
  }
  return { markdown: sections.map(({ text }) => text).join("\n"), headings: filteredHeadings };
}

/** Splits the reference into heading-led sections, tracking where each one starts. */
function ruleSections(visibleMarkdown: string, includeSubsections = false) {
  let line = 1;
  const boundary = includeSubsections ? /\n(?=#{1,4}[ \t])/ : /\n(?=#{1,3} )/;
  return visibleMarkdown.split(boundary).map((text) => {
    const startLine = line;
    line += text.split("\n").length;
    return { text, startLine };
  });
}

function findRuleSection(markdown: string, query: string) {
  const visibleMarkdown = stripMarkdownMetadata(markdown);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return undefined;

  const sections = ruleSections(visibleMarkdown);
  const headingFor = ({ text }: { text: string }, subsection = false) => {
    const pattern = subsection ? /^####[ \t]+(.+?)[ \t\r]*(?:\n|$)/ : /^#{1,3}[ \t]+(.+?)[ \t\r]*(?:\n|$)/;
    const match = pattern.exec(text);
    return match ? headingText(match[1]).toLocaleLowerCase() : "";
  };

  return (
    sections.find((section) => headingFor(section) === normalizedQuery) ??
    ruleSections(visibleMarkdown, true).find((section) => headingFor(section, true) === normalizedQuery) ??
    sections.find((section) => headingFor(section).includes(normalizedQuery)) ??
    sections.find((section) => section.text.toLocaleLowerCase().includes(normalizedQuery))
  );
}

export function findRuleExcerpt(markdown: string, query: string) {
  return (findRuleSection(markdown, query)?.text ?? "").trim();
}

/**
 * The rendered heading id of the section `findRuleExcerpt` returns, so a preview can
 * link to the same place in the full reference. Empty when the match has no heading.
 */
export function findRuleAnchorId(markdown: string, query: string) {
  const section = findRuleSection(markdown, query);
  if (!section) return "";

  const heading = extractRuleHeadings(stripMarkdownMetadata(markdown)).find(
    (candidate) => candidate.line === section.startLine
  );
  return heading?.id ?? "";
}

export interface RuleHeading {
  level: 1 | 2 | 3 | 4;
  text: string;
  id: string;
  line: number;
}

function headingText(value: string) {
  return value
    .replace(/\s+#+\s*$/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

export function headingSlug(value: string) {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase()
      .replace(/&/g, " ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "section"
  );
}

// Slugs for existing headings use single dashes, including duplicate suffixes.
export const ruleSubsectionIdPrefix = "subsection--";

export function extractRuleHeadings(markdown: string): RuleHeading[] {
  const duplicateCounts = new Map<string, number>();
  const headings: RuleHeading[] = [];

  markdown.split("\n").forEach((line, index) => {
    const match = /^(#{1,4})[ \t]+(.+?)\s*$/.exec(line);
    if (!match) return;

    const text = headingText(match[2]);
    const level = match[1].length as RuleHeading["level"];
    const slug = headingSlug(text);
    const baseId = level === 4 ? `${ruleSubsectionIdPrefix}${slug}` : slug;
    const count = (duplicateCounts.get(baseId) ?? 0) + 1;
    duplicateCounts.set(baseId, count);
    const duplicateSeparator = level === 4 ? "--" : "-";
    headings.push({
      level,
      text,
      id: count === 1 ? baseId : `${baseId}${duplicateSeparator}${count}`,
      line: index + 1
    });
  });

  return headings;
}

export function extractRuleTocHeadings(markdown: string) {
  return extractRuleHeadings(markdown).filter((heading) => heading.level <= 2);
}

/** Heading id prefix used by the standalone reference, and so by links that target it. */
export const standaloneRuleIdPrefix = "standalone-rule";

export function rulesPath(system: SystemId, roomId?: number) {
  const base = `/rules/${system}`;
  const preview = previewSelection();
  if (preview) return `${base}?room=${preview.roomId}&previewRoom=${preview.roomId}&previewPlayer=${preview.player}`;
  return roomId === undefined ? base : `${base}?room=${encodeURIComponent(roomId)}`;
}

export function rulesAnchorPath(system: SystemId, roomId: number | undefined, anchorId: string) {
  const base = rulesPath(system, roomId);
  return anchorId ? `${base}#${standaloneRuleIdPrefix}-${anchorId}` : base;
}

export function roomForRules<T extends Pick<RoomSummary, "system" | "id" | "archived">>(
  rooms: readonly T[],
  system: SystemId,
  roomParameter: string | null
) {
  const matching = rooms.filter((room) => room.system === system);
  if (roomParameter !== null) return matching.find((room) => String(room.id) === roomParameter);
  return matching.find((room) => !room.archived) ?? matching[0];
}

/**
 * The system a `/rules/<system>` address names, or null when the path is not one.
 *
 * The id is checked for shape, not for membership: a compiled list cannot know
 * about a system an admin installed, and this only decides which component to
 * mount. A well-formed id the server does not have renders the reference page,
 * which reports the server's 404 — the same as any other system whose rules
 * cannot be read.
 */
export function rulesSystemFromPath(pathname: string): SystemId | null {
  const match = /^\/rules\/([^/]+)\/?$/.exec(pathname);
  return match && isSystemId(match[1]) ? match[1] : null;
}

/**
 * The rule behind one field, where it is narrower than the section's own. Shared
 * by the character sheet and the hireling sheets, which show the same fields and
 * should point at the same reading of them.
 */
export function rulesQueryForField(key: string) {
  if (key === "level") return "Leveling Up";
  if (key === "xp") return "Experience Points";
  // The CORRUPTION heading is only a divider; GAINING CORRUPTION carries the rule.
  if (key === "corruption") return "Gaining Corruption";
  if (key === "criticalDamage") return "Critical Damage";
  return undefined;
}
