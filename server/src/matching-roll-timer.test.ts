import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setMaintenance } from "./maintenance.js";
import { scheduleMatchingKeep } from "./matching-roll-timer.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  setMaintenance({ enabled: false });
});

it("defers an accepted roll's automatic keep during maintenance and completes it only once", () => {
  const keep = vi.fn();
  scheduleMatchingKeep(Date.now() + 180_000, () => true, keep);
  vi.advanceTimersByTime(179_999);
  expect(keep).not.toHaveBeenCalled();
  setMaintenance({ enabled: true });
  vi.advanceTimersByTime(10_000);
  expect(keep).not.toHaveBeenCalled();
  setMaintenance({ enabled: false });
  vi.advanceTimersByTime(5000);
  expect(keep).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("retires a deferred keep when the pending roll changes", () => {
  const keep = vi.fn();
  let current = true;
  scheduleMatchingKeep(Date.now() + 180_000, () => current, keep);
  setMaintenance({ enabled: true });
  vi.advanceTimersByTime(180_000);
  current = false;
  setMaintenance({ enabled: false });
  vi.advanceTimersByTime(5000);
  expect(keep).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
