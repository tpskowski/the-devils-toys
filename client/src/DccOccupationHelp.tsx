import { DccRuleBook } from "./DccRuleBook";
type Props = { occupation: unknown; descriptions?: Record<string, string> };

export function DccOccupationHelp({ occupation, descriptions }: Props) {
  if (typeof occupation !== "string" || !descriptions) return null;
  const normalize = (value: string) => value.trim().toLowerCase().replaceAll("\u2019", "'");
  const name = normalize(occupation);
  const entry = Object.entries(descriptions).find(([key]) => normalize(key) === name);
  if (!entry) return null;
  const [job, description] = entry;
  return (
    <DccRuleBook label={job}>
      <p>{description}</p>
    </DccRuleBook>
  );
}
