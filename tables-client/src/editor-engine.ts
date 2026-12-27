import type { RollTable } from "@devils-toys/shared";
import { applyTableEdit } from "./tables";

interface Engine {
  default(): Promise<unknown>;
  applyTableEdit(markdown: string, id: string, table: string): string;
}

// A large edit parses the entire document twice to repair links and
// collision suffixes. Start fetching only when someone opens a grid for
// editing. Never put a draft or an Apply click behind the network.
export function createEditor(load?: () => Promise<Engine>) {
  let pending: Promise<void> | undefined;
  let engine: Engine | undefined;
  const large = (count: number) => count >= 64;
  return {
    warm(count: number) {
      if (!load || !large(count)) return;
      return (pending ??= load()
        .then(async (module) => {
          await module.default();
          engine = module;
        })
        .catch(() => {
          // Offline, unsupported, or an older cached deployment. The ordinary
          // editor remains available for the lifetime of this page.
        }));
    },
    apply(count: number, source: string, id: string, table: RollTable) {
      // The WASM string boundary encodes UTF-8. Preserve incomplete UTF-16
      // from a textarea verbatim with the original JS implementation.
      if (large(count) && engine && !/[\ud800-\udfff]/u.test(source)) {
        try {
          return engine.applyTableEdit(source, id, JSON.stringify(table));
        } catch {
          // Retry the same immutable inputs. This also gives invalid edits
          // the original error messages and keeps the draft open for repair.
        }
      }
      return applyTableEdit(source, id, table);
    }
  };
}

export const editor = createEditor(
  import.meta.env.VITE_TABLES_WASM === "1"
    ? Object.values(import.meta.glob<Engine>("../../target/editor/web/devils_tables.js"))[0]
    : undefined
);
