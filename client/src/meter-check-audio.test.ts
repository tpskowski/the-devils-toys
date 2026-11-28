import { afterEach, beforeEach, expect, it, vi } from "vitest";

const source = {
  buffer: undefined,
  connect: vi.fn(),
  disconnect: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  onended: null as (() => void) | null
};
let current: { currentTime: number; state: string };
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "suspended";
      currentTime = 10;
      destination = {};
      constructor() {
        current = this;
      }
      async resume() {
        this.state = "running";
      }
      async decodeAudioData() {
        return { duration: 3 };
      }
      createBufferSource() {
        return source;
      }
    }
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }))
  );
});
afterEach(() => vi.unstubAllGlobals());
it("activates on interaction, follows the audio clock and ends once", async () => {
  const { unlockMeterCheckAudio, meterCheckSound } = await import("./meter-check-audio");
  await unlockMeterCheckAudio();
  const sound = meterCheckSound("/test-sound");
  const ended = vi.fn();
  sound.addEventListener("ended", ended);
  await sound.play();
  expect(source.start).toHaveBeenCalledWith(0, 0);
  expect(sound.duration).toBe(3);
  current.currentTime = 11.5;
  expect(sound.currentTime).toBe(1.5);
  source.onended?.();
  expect(ended).toHaveBeenCalledOnce();
  expect(sound.currentTime).toBe(3);
});
it("does not start a sound that was cancelled during loading", async () => {
  const { unlockMeterCheckAudio, meterCheckSound } = await import("./meter-check-audio");
  await unlockMeterCheckAudio();
  const sound = meterCheckSound("/slow-sound");
  const pending = sound.play();
  sound.pause();
  await pending;
  expect(source.start).not.toHaveBeenCalled();
});
it("reports blocked playback without fetching or starting audio", async () => {
  const { meterCheckSound } = await import("./meter-check-audio");
  await expect(meterCheckSound("/blocked").play()).rejects.toThrow(/interaction/);
  expect(fetch).not.toHaveBeenCalled();
  expect(source.start).not.toHaveBeenCalled();
});
