// Enumerate a valid starting allocation from the supplied tables. Never
// import system files as code or put their labels in diagnostics.
export function* choices(d) {
  let seed = 0;
  for (const role of d.roles)
    for (const trope of d.tropes)
      for (const age of ["Young", "Adult", "Old"]) {
        const attribute = trope.attributes.find((k) => k !== role.attributes[0]);
        if (!attribute) continue;
        const freeSkills = d.skills
          .map((s) => s.key)
          .filter((k) => !role.skills.includes(k) || !trope.skills.includes(k))
          .slice(0, 2);
        const pick = (values) => values.filter((k) => k !== d.youngFeat);
        const roleFeats = pick(role.feats).slice(0, age === "Young" ? 1 : 2);
        const tropeFeat = pick(trope.feats).find((k) => !roleFeats.includes(k));
        const oldFeat = pick([...role.feats, ...trope.feats]).find((k) => !roleFeats.includes(k) && k !== tropeFeat);
        if (!tropeFeat || (age === "Old" && !oldFeat)) continue;
        const gear = role.gear.map(({ choices }) => ({ choice: seed % choices.length, name: "Example" }));
        seed++;
        yield {
          role: role.id,
          trope: trope.id,
          tropeAttribute: attribute,
          age,
          job: "Test",
          catchphrase: "Test",
          flaw: "Example",
          freeSkills,
          roleFeats,
          tropeFeat,
          ...(age === "Old" ? { oldFeat, experience: "History" } : {}),
          gear
        };
      }
}
