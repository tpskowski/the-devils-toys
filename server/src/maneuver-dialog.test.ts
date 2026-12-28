import { expect, it } from "vitest";
import { maneuverDialogSchema } from "./dcc-advancement-schema.js";
const skip = { value: "", label: "Skip" };
const choice = { value: "Custom", label: "Improvise", icon: [{ d: "M0 0L20 30Z" }] };
const panel = {
  title: "Move",
  helpLabel: "Help",
  groupLabel: "Options",
  chooseLabel: "Choose",
  backLabel: "Back",
  rollLabel: "Roll {roll}",
  pairedLabel: "Pair",
  unreachable: "Unreachable",
  instructions: { new: "Use {die}", reuse: "Reuse", automatic: "Automatic" },
  columns: 2,
  width: 480,
  buttonHeight: 54,
  iconSize: 32,
  colors: Object.fromEntries(
    "paper ink line button metal active contrast accent roll".split(" ").map((k) => [k, "#222222"])
  ),
  choices: [skip, choice]
};
it("only permits bounded vector paths and literal colors in module artwork", () => {
  expect(maneuverDialogSchema.safeParse(panel).success).toBe(true);
  expect(maneuverDialogSchema.safeParse({ ...panel, colors: { ...panel.colors, paper: "#ABCDEF" } }).success).toBe(
    true
  );
  for (const icon of [[{ d: "<script/>" }], [{ d: "M1 1", fill: "url(example)" }], Array(25).fill({ d: "M0 0" })]) {
    expect(maneuverDialogSchema.safeParse({ ...panel, choices: [skip, { ...choice, icon }] }).success).toBe(false);
  }
  expect(maneuverDialogSchema.safeParse({ ...panel, colors: { ...panel.colors, ink: "url(example)" } }).success).toBe(
    false
  );
});
it("requires unique values and a way to skip without an input", () => {
  for (const choices of [
    [skip, choice, choice],
    [choice, { value: "Other", label: "Other" }],
    [{ ...skip, input: { label: "Name", required: true } }, choice]
  ]) {
    expect(maneuverDialogSchema.safeParse({ ...panel, choices }).success).toBe(false);
  }
});
