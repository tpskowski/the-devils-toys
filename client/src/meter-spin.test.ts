import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { playMeterSpin } from "./meter-spin";

class Sound extends EventTarget {
  duration = 3.25;
  currentTime = 0;
  play = vi.fn().mockResolvedValue(undefined);
  pause = vi.fn();
}
let frame: FrameRequestCallback;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("tracks the sound playhead and adds exactly one bullet only at the end", () => {
  const audio = new Sound();
  const progress = vi.fn();
  const complete = vi.fn();
  playMeterSpin(audio as unknown as HTMLAudioElement, progress, complete);
  expect(audio.play).toHaveBeenCalledOnce();
  audio.currentTime = 1.625;
  frame(1000);
  expect(progress).toHaveBeenLastCalledWith(0.5);
  frame(2000); // A buffering sound stays at the same angle.
  expect(progress).toHaveBeenLastCalledWith(0.5);
  expect(complete).not.toHaveBeenCalled();
  audio.dispatchEvent(new Event("ended"));
  audio.dispatchEvent(new Event("ended"));
  expect(complete).toHaveBeenCalledOnce();
});
it("cancels on close, changed character or changed count without adding anything", () => {
  const audio = new Sound();
  const complete = vi.fn();
  const cancel = playMeterSpin(audio as unknown as HTMLAudioElement, vi.fn(), complete);
  cancel();
  audio.dispatchEvent(new Event("ended"));
  expect(audio.pause).toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});
it("finishes a short silent spin if playback is rejected", async () => {
  const audio = new Sound();
  audio.play.mockRejectedValue(new Error("Playback blocked"));
  const complete = vi.fn();
  playMeterSpin(audio as unknown as HTMLAudioElement, vi.fn(), complete);
  await Promise.resolve();
  frame(performance.now() + 801);
  expect(complete).toHaveBeenCalledOnce();
});
it("recovers from an indefinitely stalled load", () => {
  const audio = new Sound();
  const complete = vi.fn();
  playMeterSpin(audio as unknown as HTMLAudioElement, vi.fn(), complete);
  frame(performance.now());
  vi.advanceTimersByTime(10001);
  frame(performance.now() + 801);
  expect(complete).toHaveBeenCalledOnce();
});
