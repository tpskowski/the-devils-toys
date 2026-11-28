import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiceRollSound } from "./dice-sound";

describe("dice sound lifecycle", () => {
  const sources: {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }[] = [];
  let state: AudioContextState;
  let decode: ReturnType<typeof vi.fn>;
  let resume: ReturnType<typeof vi.fn>;
  let close: ReturnType<typeof vi.fn>;
  let sound: DiceRollSound;

  beforeEach(() => {
    sources.length = 0;
    state = "running";
    decode = vi.fn().mockResolvedValue({ duration: 1 });
    resume = vi.fn().mockResolvedValue(undefined);
    close = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    vi.stubGlobal(
      "AudioContext",
      class {
        get state() {
          return state;
        }
        destination = {};
        resume = resume;
        close = close;
        decodeAudioData = decode;
        createGain() {
          return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
        }
        createBufferSource() {
          const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
          sources.push(source);
          return source;
        }
      }
    );
    sound = new DiceRollSound();
  });

  afterEach(() => {
    sound.dispose();
    vi.unstubAllGlobals();
  });

  it("reuses the recording and stops the previous voice before a new roll", async () => {
    await sound.play();
    await sound.play();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sources).toHaveLength(2);
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].start).toHaveBeenCalledOnce();
  });

  it.each(["stop", "dispose"] as const)("cancels loading playback on %s", async (action) => {
    let decoded!: (buffer: object) => void;
    decode.mockReturnValue(
      new Promise((resolve) => {
        decoded = resolve;
      })
    );
    const playing = sound.play();
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    sound[action]();
    decoded({ duration: 1 });
    await playing;
    expect(sources).toHaveLength(0);
  });

  it("does not replay a blocked roll when a later gesture unlocks audio", async () => {
    state = "suspended";
    await sound.play();
    expect(sources).toHaveLength(0);
    state = "running";
    sound.prepare();
    await Promise.resolve();
    expect(sources).toHaveLength(0);
    await sound.play();
    expect(sources).toHaveLength(1);
  });

  it("silently tolerates autoplay rejection and a failed audio download", async () => {
    state = "suspended";
    resume.mockRejectedValue(new Error("NotAllowedError"));
    vi.mocked(fetch).mockResolvedValue({ ok: false } as Response);
    await expect(sound.play()).resolves.toBeUndefined();
    expect(sources).toHaveLength(0);
  });

  it("stops active playback and releases the context on disposal", async () => {
    await sound.play();
    sound.dispose();
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    await sound.play();
    expect(sources).toHaveLength(1);
  });
});
