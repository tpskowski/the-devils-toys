// Keep exactly the rich-text editor's Markdown tokenizer, including source
// positions and entity decoding. The host owns target recognition, visibility,
// search, heading selection and rewrites. These records carry no HTML.
import remarkDirective from "remark-directive";
import remarkParse from "remark-parse";
import { unified } from "unified";
const plain = unified().use(remarkParse).freeze();
const directives = unified().use(remarkParse).use(remarkDirective).freeze();
const types = new Set(["textDirective", "leafDirective", "containerDirective"]);

function collect(root, withDirectives) {
  const nodes = [];
  const values = [];
  const stack = [root];
  let depth = 0;
  // Store each leaf once, including in deeply nested directives.
  while (stack.length) {
    const n = stack.pop();
    if (n.close) {
      n.close.to = values.length;
      depth--;
      continue;
    }
    if (withDirectives && types.has(n.type)) {
      const record = {
        type: n.type,
        name: n.name,
        attributes: n.attributes ?? {},
        start: n.position.start.offset,
        end: n.position.end.offset,
        children: n.children.map((c) => c.type),
        from: values.length
      };
      nodes.push(record);
      stack.push({ close: record });
      depth++;
    }
    if (typeof n.value === "string") {
      if (depth || !withDirectives) values.push(n.value);
    } else if (n.children) {
      for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
  }
  return { nodes, values };
}
globalThis.directiveSyntax = (source) => JSON.stringify(collect(directives.parse(source), true));
globalThis.headingSyntax = (source) =>
  JSON.stringify(
    plain
      .parse(source)
      .children.filter((n) => n.type === "heading")
      .map((n) => collect(n, false).values)
  );
