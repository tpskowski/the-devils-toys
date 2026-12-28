import type { ChatMessage, ChatDicePair, DicePresentation, KeptMatchingResult } from "@devils-toys/shared";
import { roomDisplayName } from "./display-name.js";
import { meterCheckForMessage } from "./meter-checks.js";
import { all, db, one } from "./db.js";

/** Use the same policy-filtered dice that viewers receive. A d66 also
 * has two six-sided components, but its tens and units are a single result. */
export function publicDicePair(animation: DicePresentation | undefined, check = false): ChatDicePair | undefined {
  if (!animation || animation.separateValues || animation.dice.length !== 2) return;
  if (animation.dice.some((die) => die.shape !== 6 || die.role || die.custom || !die.kept)) return;
  const [first, second] = animation.dice;
  return { values: [first.value, second.value], appearance: animation.appearance, check };
}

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
  dcc_skill_json?: string | null;
  dcc_attack_json?: string | null;
  dcc_cast_json?: string | null;
  push_review?: number;
  push_source_id?: number | null;
  matching_result_json?: string | null;
  dice_pair_json?: string | null;
  roll_class?: string | null;
  created_at: string;
}) {
  return {
    id: row.id,
    pushReview: row.push_review ? true : undefined,
    pushSourceId: row.push_source_id ?? undefined,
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
    dccSkill: row.dcc_skill_json ? (JSON.parse(row.dcc_skill_json) as ChatMessage["dccSkill"]) : undefined,
    dccAttack: row.dcc_attack_json ? (JSON.parse(row.dcc_attack_json) as ChatMessage["dccAttack"]) : undefined,
    dccCast: row.dcc_cast_json ? (JSON.parse(row.dcc_cast_json) as ChatMessage["dccCast"]) : undefined,
    dicePair: row.dice_pair_json ? JSON.parse(row.dice_pair_json) : undefined,
    rollClass:
      row.roll_class === "crit" || row.roll_class === "success" || row.roll_class === "failure"
        ? (row.roll_class as ChatMessage["rollClass"])
        : undefined,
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

export const publicHistoryQuery = `SELECT m.id, m.room_id, m.account_id, a.username, c.name AS character_name,
    m.kind, m.body, m.detail, m.roll_class, m.dice_pair_json, json_extract(m.save_check_json,'$.review') AS push_review, m.push_source_id,
    m.matching_result_json, m.dcc_attack_json, m.dcc_skill_json, m.dcc_cast_json, m.mercurial_message_id,
    m.mercurial_effect_index, m.mercurial_option, m.mercurial_target,
    json_extract(m.mercurial_result_json, '$.spellLost') AS siphon_loss, m.created_at
  FROM messages m JOIN accounts a ON a.id = m.account_id
  LEFT JOIN memberships rm ON rm.room_id = m.room_id AND rm.account_id = m.account_id
  LEFT JOIN characters c ON c.id = rm.active_character_id
  WHERE m.room_id = ? ORDER BY m.id DESC LIMIT 200`;

const privateRollSelect = `SELECT pr.id, pr.room_id, pr.account_id, a.username, pr.expression, pr.result, pr.created_at
  FROM private_rolls pr JOIN accounts a ON a.id = pr.account_id`;

// A GM can push a player's check. The author changes, but the private audience stays the same.
export const privateHistoryQuery = `${privateRollSelect}
  WHERE pr.room_id = ? AND (COALESCE(json_extract(pr.result, '$.recipientId'), pr.account_id) = ? OR ? = 'gm')
  ORDER BY pr.id DESC LIMIT 200`;

export const gmRollLogQuery = `SELECT id, expression, result, created_at FROM private_rolls
  WHERE room_id = ? ORDER BY id DESC LIMIT 100`;

export function recordPrivateRoll(
  roomId: number,
  authorId: number,
  expression: string,
  result: object,
  recipientId = authorId
) {
  const stored = recipientId === authorId ? result : { ...result, recipientId };
  const inserted = db
    .prepare("INSERT INTO private_rolls (room_id, account_id, expression, result) VALUES (?, ?, ?, ?)")
    .run(roomId, authorId, expression, JSON.stringify(stored));
  return privateRollMessage(
    one<Parameters<typeof privateRollMessage>[0]>(`${privateRollSelect} WHERE pr.id = ?`, inserted.lastInsertRowid)!
  );
}

export function privateRollHistory(roomId: number, accountId: number, role: "gm" | "player") {
  return all<Parameters<typeof privateRollMessage>[0]>(privateHistoryQuery, roomId, accountId, role)
    .reverse()
    .map(privateRollMessage);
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
    outcome?: { tier?: string; label: string; style?: ChatMessage["rollClass"] };
    matchingPool?: { label: string };
    keptMatchingResult?: KeptMatchingResult;
    visibility?: "private" | "invisible";
    saveCheck?: { review?: boolean };
    pushSourceId?: number;
  };
  return {
    id: row.id,
    roomId: row.room_id,
    accountId: row.account_id,
    username: row.username,
    displayName: roomDisplayName(row.room_id, row.account_id, row.username),
    kind: "roll" as const,
    body: `${row.expression} → ${result.matchingPool?.label ?? result.separateValues?.join(", ") ?? result.total}${result.outcome?.tier ? ` · ${result.outcome.label}` : ""}`,
    rollClass: result.outcome?.style,
    detail: result.detail,
    keptMatchingResult: result.keptMatchingResult,
    private: true,
    pushReview: result.saveCheck?.review || undefined,
    pushSourceId: result.pushSourceId,
    rollVisibility: result.visibility ?? "private",
    createdAt: row.created_at
  };
}
