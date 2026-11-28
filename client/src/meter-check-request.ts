import type { CharacterSheetDefinition } from "@devils-toys/shared";

export function meterCheckCounts(definition: CharacterSheetDefinition, sheet: Record<string, unknown>) {
  return Object.fromEntries(
    definition.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.meter?.check)
      .map((field) => [field.key, sheet[field.key] ?? null])
  );
}

interface CheckContext {
  accountId: number;
  roomId: number;
  characterId: number;
  fieldKey: string;
}

/** An uncertain response still belongs to the original action, even after a reload. */
export class MeterCheckRequests {
  private readonly pending = new Map<string, { fieldKey: string; expectedCount: number; requestId: string }>();

  get(context: CheckContext, expectedCount: number) {
    const key = JSON.stringify(context);
    let request = this.pending.get(key);
    if (!request) {
      request = { fieldKey: context.fieldKey, expectedCount, requestId: crypto.randomUUID() };
      this.pending.set(key, request);
    }
    return request;
  }

  clear(context: CheckContext) {
    this.pending.delete(JSON.stringify(context));
  }
}

// Keep uncertain requests when the sheet closes and reopens in this session.
export const pendingMeterChecks = new MeterCheckRequests();
