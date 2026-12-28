import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
// Run from the repository root after npm ci. The Markdown and JSON files
// in docs are the source of truth. The output carries no runtime scripts.
const req = createRequire(resolve("client/package.json"));
const h = req("react").createElement;
const { renderToStaticMarkup: render } = req("react-dom/server");
const moduleDefault = async (name) => (await import(pathToFileURL(req.resolve(name)).toString())).default;
const Markdown = await moduleDefault("react-markdown");
const gfm = await moduleDefault("remark-gfm");
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.match(commit, /^[a-f0-9]{40}$/);
const repo = "https://github.com/tpskowski/the-devils-toys/blob/" + commit + "/";
const file = (name) => readFileSync("docs/benchmarks/" + name + "-linux-x64.json", "utf8");
const source = JSON.parse(file("server"));
const repeat = JSON.parse(file("server-rust-first"));
assert.deepEqual(source.environment, repeat.environment);
assert.deepEqual(source.order, ["node", "rust", "rust", "node"]);
assert.deepEqual(repeat.order, ["rust", "node", "node", "rust"]);
const orders = [
  ["nodeFirst", "Node first", source.operations],
  ["rustFirst", "Rust first", repeat.operations]
];
const svg64 = readFileSync("docs/benchmarks/exports.svg").toString("base64");
const nav = [];
let ix = 0;
const heading = (level, children, key) => {
  const id = key || "section-" + ++ix;
  if (level < 4) nav.push({ id, level, children });
  return h("h" + level, { id }, children);
};
const markdown = (local, topID, dropImage = false) => {
  const text = readFileSync(local, "utf8");
  const base = new URL(local, repo);
  return render(
    h(
      Markdown,
      {
        remarkPlugins: [gfm],
        components: {
          h1: ({ children }) => heading(1, children, topID),
          h2: ({ children }) => heading(2, children),
          h3: ({ children }) => heading(3, children),
          a: ({ children, href }) => {
            const url = new URL(href, base);
            const dest =
              url.href === repo + "docs/benchmarks/results.md"
                ? "#tables"
                : url.href === repo + "docs/rust-port-report.md"
                  ? "#overview"
                  : url.href;
            assert(dest.startsWith("#") || dest.startsWith("https://"));
            return h("a", { href: dest }, children);
          },
          img: ({ src, alt }) => {
            if (dropImage) return null;
            assert(src.endsWith("exports.svg"));
            return h("img", { alt, width: "1060", height: "488", src: "data:image/svg+xml;base64," + svg64 });
          },
          table: ({ children }) =>
            h(
              "div",
              { className: "scroll", role: "region", "aria-label": "Scrollable results table", tabIndex: 0 },
              h("table", {}, children)
            )
        }
      },
      text
    )
  );
};
const overview = markdown("docs/rust-port-report.md", "overview");
const names = {
  status: "Server status",
  me: "Current account",
  roomList: "List rooms",
  room: "Open room",
  characters: "Roster",
  tableList: "Table list",
  postChat: "Send chat",
  history: "Chat history",
  roll: "Roll without 3D",
  login: "Sign in",
  editorTags: "Editor tags",
  editorSets: "Editor sets",
  "1d20": "Physical d20",
  "3d6": "Physical 3d6"
};
for (let i = 1; i <= source.environment.additionalSystems; i++)
  for (const [s, n] of [
    ["Room", "room"],
    ["Roster", "roster"],
    ["Tables", "table list"]
  ])
    names["extra" + i + s] = "System " + String.fromCharCode(64 + i) + " · " + n;
const exercise = (metric, key, values) => {
  assert(Object.hasOwn(names, key), key);
  const a = values.node.ms[metric],
    b = values.rust.ms[metric];
  assert(a > 0 && b > 0);
  const rate = 100 * (b / a - 1);
  const bars = [
    [a, "node"],
    [b, "rust"]
  ].map(([n, style]) => h("i", { key: style, className: style, style: { width: (100 * n) / Math.max(a, b) + "%" } }));
  return h(
    "tr",
    { key },
    h("th", { scope: "row" }, names[key]),
    h("td", {}, a.toFixed(3)),
    h("td", {}, b.toFixed(3)),
    h("td", { className: "bar", "aria-hidden": "true" }, bars),
    h("td", { className: rate > 0 ? "more" : "less" }, (rate > 0 ? "+" : "") + rate.toFixed(1) + "%")
  );
};
const metrics = [
  ["p50", "Median"],
  ["p95", "95th percentile"],
  ["p99", "99th percentile"]
];
// Choose the sample and percentile with CSS alone. Browsers without
// :has() show all six tables and their labels.
const choices = (title, name, options, initial) =>
  h(
    "fieldset",
    {},
    h("legend", {}, title),
    ...options.map(([key, label]) =>
      h("label", { key }, h("input", { type: "radio", name, id: key, defaultChecked: key === initial }), label)
    )
  );
const interactive = render(
  h(
    "section",
    { className: "latency" },
    heading(1, "Request times", "latency"),
    h(
      "p",
      {},
      "Compare the two samples by selecting which host ran first, then choose a percentile. The 95th percentile is the time within which 95% of requests finished. A negative change means Rust responded faster. The times include the local HTTP request and reading the reply. A and B identify additional systems installed for testing.",
      h(
        "span",
        { className: "chart-key" },
        " Each row has its own scale. Node is the upper bar and Rust is the lower bar."
      )
    ),
    h(
      "div",
      { className: "choices" },
      choices("Test order", "order", orders, "nodeFirst"),
      choices("Time per request", "metric", metrics, "p95")
    ),
    ...orders.map(([id, title, operations]) =>
      h(
        "div",
        { key: id, className: "comparison " + id },
        ...metrics.map(([metric, label]) =>
          h(
            "div",
            {
              className: "scroll metric " + metric,
              key: metric,
              tabIndex: 0,
              "aria-label": title + " · " + label + " in milliseconds",
              role: "region"
            },
            h(
              "table",
              {},
              h("caption", {}, title + " · " + label + " in milliseconds"),
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  ...["Operation", "Node", "Rust", "Node / Rust", "Change"].map((v, k) =>
                    h(
                      "th",
                      {
                        key: k,
                        scope: "col",
                        className: k === 3 ? "bar" : k === 1 ? "node-label" : k === 2 ? "rust-label" : ""
                      },
                      v
                    )
                  )
                )
              ),
              h(
                "tbody",
                {},
                Object.entries(operations).map(([key, values]) => exercise(metric, key, values))
              )
            )
          )
        )
      )
    ),
    h(
      "p",
      { className: "note" },
      "Timing runs used a single Linux x64 cloud host. The table includes the physical solver selected by default in each build. The extended samples, CPU use and replay checks are in the benchmark tables below."
    )
  )
);
const tables = markdown("docs/benchmarks/results.md", "tables", overview.includes("data:image/svg+xml"));
const links = render(
  h(
    "nav",
    { "aria-label": "Contents" },
    nav.map(({ id, level, children }) => h("a", { key: id, href: "#" + id, className: "level" + level }, children))
  )
);
const css = readFileSync(new URL("./report.css", import.meta.url), "utf8");
const header =
  '<div class="mast"><a href="#overview">The Devil’s Toys</a><span>Rust port &nbsp; / &nbsp; Experimental</span></div>';
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><title>The Devil’s Toys · Rust compatibility and performance</title><style>' +
  css +
  '</style></head><body><a class="skip" href="#overview">Skip to report</a>' +
  header +
  '<div class="page"><aside><p>Contents</p>' +
  links +
  '</aside><main><details class="mobile-contents"><summary>Contents</summary>' +
  links +
  "</details>" +
  '<div class="jump"><a href="#latency">Compare request times</a><a href="#tables">All benchmarks</a></div>' +
  overview +
  interactive +
  tables +
  '<footer>Report revision <a href="' +
  repo +
  'docs/rust-port-report.md">' +
  commit.slice(0, 12) +
  '</a> · <a href="#overview">Return to top</a></footer></main></div></body></html>';
assert(!html.includes("<script") && !html.includes("[object Object]"));
mkdirSync("target/package", { recursive: true });
writeFileSync("target/package/rust-port-report.html", html);
console.log(nav.length, "sections,", Object.keys(source.operations).length, "operations,", html.length, "characters.");
