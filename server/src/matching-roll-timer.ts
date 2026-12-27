import { readMaintenance } from "./maintenance.js";

/** Only a roll already accepted by the server has a timer. Its keep can
 * change sheets and encounters as well as history, so wait for service to
 * resume. A reroll or manual keep invalidates the previous timer. */
export function scheduleMatchingKeep(expiresAt: number, isCurrent: () => boolean, keep: () => void) {
  function finish() {
    if (!isCurrent()) return;
    if (readMaintenance().enabled) {
      setTimeout(finish, 1000).unref();
      return;
    }
    keep();
  }
  setTimeout(finish, Math.max(0, expiresAt - Date.now())).unref();
}
