import type { ChatMessage, KeptMatchingResult } from "@devils-toys/shared";
import { roomDisplayName } from "./display-name.js";
import { meterCheckForMessage } from "./meter-checks.js";

/** Public/history readers must not resurrect a stale, incompatible active identity. */
export function publicMessage(row: {
  id: number;
  room_id: number;
  account_id: number;
  username: string;
  character_name?: string | null;
  kind: "chat" | "roll" | "system";
  body: string;
  detail?: string;
  mercurial_message_id?: number | null;
  siphon_loss?: number | null;
  mercurial_target?: string;
  mercurial_option?: number;
  mercurial_effect_index?: number | null;
  dcc_attack_json?: string | null;
  dcc_cast_json?: string | null;
  matching_result_json?: string | null;
  created_at: string;
}) {
  return {
    id: row.id,
    roomId: row.room_id,
    accountId: row.account_id,
    username: row.username,
    displayName: roomDisplayName(row.room_id, row.account_id, row.username),
    mercurialSource:
      row.mercurial_message_id && row.mercurial_effect_index != null
        ? {
            messageId: row.mercurial_message_id,
            index: row.mercurial_effect_index,
            option: row.mercurial_option ?? 0,
            target: row.mercurial_target || undefined,
            noSpellLost:
              row.siphon_loss === 0 ||
              (row.siphon_loss == null && row.detail?.endsWith("\nNo spell lost.")) ||
              undefined
          }
        : undefined,
    dccAttack: row.dcc_attack_json ? (JSON.parse(row.dcc_attack_json) as ChatMessage["dccAttack"]) : undefined,
    dccCast: row.dcc_cast_json ? (JSON.parse(row.dcc_cast_json) as ChatMessage["dccCast"]) : undefined,
    meterCheck: meterCheckForMessage(row.id),
    keptMatchingResult: row.matching_result_json
      ? (JSON.parse(row.matching_result_json) as KeptMatchingResult)
      : undefined,
    kind: row.kind,
    body: row.body,
    detail: row.detail,
    createdAt: row.created_at
  };
}

export function privateRollMessage(row: {
  id: number;
  room_id: number;
  account_id: number;
  username: string;
  character_name?: string | null;
  expression: string;
  result: string;
  created_at: string;
}) {
  const result = JSON.parse(row.result) as {
    total: number;
    separateValues?: number[];
    detail?: string;
    matchingPool?: { label: string };
    keptMatchingResult?: KeptMatchingResult;
    visibility?: "private" | "invisible";
  };
  return {
    id: row.id,
    roomId: row.room_id,
    accountId: row.account_id,
    username: row.username,
    displayName: roomDisplayName(row.room_id, row.account_id, row.username),
    kind: "roll" as const,
    body: `${row.expression} → ${result.matchingPool?.label ?? result.separateValues?.join(", ") ?? result.total}`,
    detail: result.detail,
    keptMatchingResult: result.keptMatchingResult,
    private: true,
    rollVisibility: result.visibility ?? "private",
    createdAt: row.created_at
  };
}
