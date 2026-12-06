import { expect, it } from "vitest";
import type { SystemCompositionModule } from "@devils-toys/shared";
import { roleLabel } from "./BooksConfiguration";

it("adds an owner label only for a role or trope with a declared owner", () => {
  const wizard: SystemCompositionModule = {
    id: "wizard",
    label: "Wizard",
    kind: "role",
    requires: [],
    contentModules: []
  };
  const book: SystemCompositionModule = { ...wizard, kind: "book", id: "setting/core", label: "Core" };
  const modules = [wizard, book];
  expect(roleLabel(wizard, modules)).toBe("Wizard");
  expect(roleLabel({ ...wizard, id: "missing/role/wizard" }, modules)).toBe("Wizard");
  for (const kind of ["role", "trope"])
    expect(roleLabel({ ...wizard, id: `setting/core/${kind}/wizard` }, modules)).toBe("Wizard — Core");
});
