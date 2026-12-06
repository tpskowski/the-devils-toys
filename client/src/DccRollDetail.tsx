import type { ChatMessage } from "@devils-toys/shared";
import { InlineMarkdown } from "./InlineMarkdown";

export function DccRollDetail({ message, markdown = true }: { message: ChatMessage; markdown?: boolean }) {
  const detail = message.detail ?? "";
  const table =
    message.dccAttack && / \u00b7 (critical|fumble) \u2192 -?\d+$/.test(message.body)
      ? /^(.*?) \u00b7 (Crit Table [IV]+|Fumbles) \u00b7 ([\s\S]+)$/.exec(detail)
      : null;
  if (!table) return <small>{markdown ? <InlineMarkdown>{detail}</InlineMarkdown> : detail}</small>;
  return (
    <small className="dcc-table-result">
      <span>{table[1]}</span>
      <strong>{table[2]}</strong>
      <span>
        <InlineMarkdown>{table[3]}</InlineMarkdown>
      </span>
    </small>
  );
}
