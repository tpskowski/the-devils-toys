import type { GuideNames } from "@devils-toys/shared";
import { findRuleExcerpt } from "./rules";

export function packetPrompts(markdown: string, prefix: string, choice: string, numbered = false) {
  return findRuleExcerpt(markdown, prefix + " " + choice)
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => (numbered ? /^\d+\. /.test(line) : line.startsWith("- ")))
    .map((line) => line.replace(/^- /, ""));
}

export function rollName(config: GuideNames, pronouns: string, current: string, random = Math.random) {
  const given =
    config.given.find((group) => group.match === pronouns)?.names ?? config.given.flatMap((group) => group.names);
  const options = given
    .flatMap((first) => config.surnames.map((last) => first + " " + last))
    .filter((name) => name !== current.trim());
  return options[Math.floor(random() * options.length)] ?? current;
}
