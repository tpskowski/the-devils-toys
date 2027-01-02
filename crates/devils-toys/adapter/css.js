// PostCSS owns tokenization and syntax errors. The host applies the
// allowlist, resolves assets and emits styles. Never expose a recursive
// tree from an unexpected nested rule to the serializer.
import postcss from "postcss";

function item(node, depth) {
  const result = { type: node.type };
  if (node.type === "rule") result.selector = node.selector;
  if (node.type === "atrule") {
    result.name = node.name;
    result.params = node.params;
  }
  if (node.type === "decl") {
    result.prop = node.prop;
    result.value = node.value;
    result.important = !!node.important;
    result.line = node.source.start.line;
  }
  if (node.nodes && depth < 2) result.nodes = list(node.nodes, depth + 1);
  return result;
}
function list(nodes, depth) {
  return nodes.filter((node) => node.type !== "comment").map((node) => item(node, depth));
}
globalThis.cssSyntax = (source) => {
  try {
    return JSON.stringify({ nodes: list(postcss.parse(source, { from: undefined, map: false }).nodes, 0) });
  } catch (error) {
    return JSON.stringify({ error: error.message });
  }
};
