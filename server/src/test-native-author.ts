// Run the same deliberately malformed declarations through both installers.
// Keep mismatches until afterAll so a test expecting an exception cannot hide
// a broken comparison. Only the test suite can inject mock built-in systems.
import { afterAll, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { builtinSystems } from "./builtin-systems.js";
import type { SystemBundleContent } from "./system-bundles.js";

const binary = process.env.DEVILS_TEST_AUTHOR_BIN!;
type Package = Pick<SystemBundleContent, "system"> & Partial<Pick<SystemBundleContent, "tables" | "rules">>;
const errors: string[] = [];
let checks = 0;

function compare<T extends Package>(phase: "bundle" | "creation", original: (data: T) => void) {
  return (data: T) => {
    const index = ++checks;
    const { system, tables, rules } = data;
    const input =
      JSON.stringify(["input.references", [{ phase, system, tables, rules, builtins: Object.keys(builtinSystems) }]]) +
      "\n";
    const result = spawnSync(binary, ["rules"], { input, encoding: "utf8", timeout: 30000 });
    let reference: string | undefined;
    try {
      original(data);
    } catch (e) {
      reference = (e as Error).message;
      throw e;
    } finally {
      let response: { value?: boolean; error?: string } | undefined;
      if (result.status === 0) {
        try {
          response = JSON.parse(result.stdout);
        } catch {
          /* Invalid responses always fail below. */
        }
      }
      if (!response || (reference === undefined ? response.value !== true : response.error !== reference)) {
        errors.push(
          phase +
            " #" +
            index +
            " expected " +
            (reference ?? "success") +
            " received " +
            (response?.error ?? (response?.value === true ? "success" : "invalid response"))
        );
      }
    }
  };
}

vi.doMock("./system-install.js", async (load) => {
  const original = await load<typeof import("./system-install.js")>();
  return {
    ...original,
    refuseUninstallableBundle: compare("bundle", original.refuseUninstallableBundle),
    refuseUninstallableCreation: compare("creation", original.refuseUninstallableCreation)
  };
});
afterAll(() => {
  if (errors.length) throw Error(errors.join("\n"));
  if (checks) console.info("Native installer comparisons passed", checks);
});
