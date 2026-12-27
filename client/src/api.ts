import { previewApiPath } from "./player-preview";
import { receiveDice } from "./dice-events";
import { refreshMaintenance, reportBlockedRead, type DicePresentation } from "@devils-toys/shared";

/**
 * A failed request, carrying the status beside the server's own sentence. A
 * caller that only wants to show the message keeps reading `.message` as before;
 * one that has to tell a refusal from a clash — a stale calendar save answering
 * 409 — can ask rather than matching on the wording of a sentence.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The server response, for callers whose recovery depends on its code. */
    readonly payload: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isMaintenanceError(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status === 503 &&
    (error.payload as { code?: string } | null)?.code === "MAINTENANCE"
  );
}

/** A room read can fail temporarily without ending access to the open editor. */
export function isRoomAccessError(error: unknown): error is ApiError {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const hasJsonBody = init?.body && !(init.body instanceof FormData);
  const response = await fetch(previewApiPath(path), {
    ...init,
    headers: { ...(hasJsonBody ? { "Content-Type": "application/json" } : {}), ...init?.headers }
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({ error: "Request failed." }));
    if (response.status === 503 && payload?.code === "MAINTENANCE") {
      if ((init?.method ?? "GET") === "GET") reportBlockedRead();
      else refreshMaintenance();
    }
    throw new ApiError(
      typeof payload?.error === "string" ? payload.error : "Request failed.",
      response.status,
      payload
    );
  }
  if (path === "/api/logout" || path === "/api/login") refreshMaintenance();
  if (response.status === 204) return undefined as T;
  const type = response.headers.get("content-type") ?? "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  if (
    init?.method &&
    init.method !== "GET" &&
    typeof payload === "object" &&
    payload &&
    Array.isArray(payload.diceAnimations)
  ) {
    for (const animation of payload.diceAnimations as DicePresentation[]) receiveDice(animation);
  }
  return payload as T;
}
