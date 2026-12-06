import { dccCurrentLevel } from "@devils-toys/shared";

export function dccNameParts(sheet: Record<string, unknown>) {
  const title = dccCurrentLevel(sheet) === 0 ? "" : String(sheet.title ?? "").trim();
  const connector = String(sheet.titleConnector ?? "the");
  return { connector, title };
}

export function dccSheetName(name: string, sheet: Record<string, unknown>) {
  const { connector, title } = dccNameParts(sheet);
  return title ? [name, connector.trim(), title].filter(Boolean).join(" ") : name;
}
