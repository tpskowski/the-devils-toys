import type { DicePresentation } from "@devils-toys/shared";

export const DICE_EVENT = "devils-dice-roll";
export const DICE_QUEUE_LIFETIME = 15_000;

export interface QueuedDiceAnimation {
  animation: DicePresentation;
  receivedAt: number;
}

export function takeNextDiceAnimation(
  queue: QueuedDiceAnimation[],
  now: number,
  heldId?: string,
  overlapGroup?: string
) {
  while (queue.length && now - queue[0].receivedAt > DICE_QUEUE_LIFETIME) queue.shift();
  if (overlapGroup) {
    if (heldId) return;
    const index = queue.findIndex(({ animation }) => animation.overlapGroup === overlapGroup && animation.physics);
    return index < 0 ? undefined : queue.splice(index, 1)[0];
  }
  if (!heldId) return queue.shift();
  const index = queue.findIndex(({ animation }) => animation.id === heldId || animation.continues === heldId);
  return index < 0 ? undefined : queue.splice(index, 1)[0];
}

export function receiveDice(animation: DicePresentation) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(DICE_EVENT, { detail: animation }));
}
/** Room-scoped live deduplication. History is never passed here. */
export class DiceInbox {
  private seen = new Set<string>();
  constructor(private roomId: number) {}
  accept(animation: DicePresentation) {
    if (animation.version !== 1 || animation.roomId !== this.roomId || this.seen.has(animation.id)) return false;
    this.seen.add(animation.id);
    if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
    return true;
  }
}
