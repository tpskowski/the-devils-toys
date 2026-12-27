// Compare generated types and constants with the previously shipped shared
// package in a second, trusted checkout. The shared package is browser-only.
import ts from "typescript";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
if (!process.argv[2]) throw Error("Provide a reference checkout");
const file = resolve("shared/src/wire.ts");
const legacy = resolve(process.argv[2], "shared/src/index.ts");
const program = ts.createProgram([file, legacy], {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true
});
const checker = program.getTypeChecker();
function symbols(name) {
  const module = program.getSourceFile(name);
  if (!module) throw Error("Missing " + name);
  return new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(module)).map((s) => [s.getName(), s]));
}
const previous = symbols(legacy);
const current = symbols(file);
const before = await import(pathToFileURL(legacy));
const after = await import(pathToFileURL(file));
const { defaultCalendar } = await import(pathToFileURL(resolve(process.argv[2], "server/src/calendar.ts")));
if (!isDeepStrictEqual(defaultCalendar(), after.newRoomCalendar())) throw Error("New-room calendar changed.");
const results = { mutual: [], widened: [], added: [], constants: [], failed: [] };
for (const [name, symbol] of current) {
  if (!previous.has(name)) {
    results.added.push(name);
    continue;
  }
  if (name in after) {
    if (!isDeepStrictEqual(after[name], before[name])) results.failed.push(name + " value");
    else results.constants.push(name);
    continue;
  }
  const oldType = checker.getDeclaredTypeOfSymbol(previous.get(name));
  const newType = checker.getDeclaredTypeOfSymbol(symbol);
  if (!checker.isTypeAssignableTo(oldType, newType)) results.failed.push(name + " rejects old shape");
  else if (!checker.isTypeAssignableTo(newType, oldType)) results.widened.push(name);
  else results.mutual.push(name);
}
console.log(JSON.stringify(results, null, 2));
// SQLite has always sent null for a missing message detail.
if (results.failed.length || results.widened.some((name) => name !== "ChatMessage")) process.exitCode = 1;
