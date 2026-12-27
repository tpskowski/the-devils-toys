// Build disposable systems under the acceptance runner's new scratch
// directory. Never replace an existing directory or ship these fixtures as
// installed data. All source material is the public Toybox example.
import path from "node:path";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

export async function copyToybox(root, id, name) {
  await mkdir(root);
  await cp("fixtures/toybox", root, { recursive: true });
  const contents = async (file) => JSON.parse(await readFile(path.join(root, file), "utf8"));
  const save = async (file, value) => writeFile(path.join(root, file), JSON.stringify(value));
  const system = await contents("system.json");
  delete system.characterCreation;
  Object.assign(system, { id, name });
  for (const file of ["items.json", "traits.json"]) {
    await save(file, { ...(await contents(file)), system: id });
  }
  await save("devilsystem.json", { ...(await contents("devilsystem.json")), systemId: id, systemName: name });
  return system;
}
