/** One audio context, activated by ordinary table interaction, serves shared checks. */
let context: AudioContext | undefined;
const buffers = new Map<string, Promise<AudioBuffer>>();

export function unlockMeterCheckAudio(): Promise<void> {
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") return context.resume().catch(() => {});
  } catch {
    /* The presentation offers a manual replay if audio is unavailable. */
  }
  return Promise.resolve();
}

export type MeterSpinAudio = Pick<
  HTMLAudioElement,
  "duration" | "currentTime" | "play" | "pause" | "addEventListener" | "removeEventListener"
>;

/** Adapts Web Audio to the existing playhead-driven cylinder animation. */
export function meterCheckSound(url: string): MeterSpinAudio {
  const events = new EventTarget();
  let source: AudioBufferSourceNode | undefined;
  let duration = NaN;
  let started = 0;
  let position = 0;
  let generation = 0;
  return {
    get duration() {
      return duration;
    },
    get currentTime() {
      return source && context ? Math.min(duration, context.currentTime - started) : position;
    },
    set currentTime(value) {
      position = value;
    },
    async play() {
      const ownGeneration = ++generation;
      const audioContext = context;
      if (!audioContext || audioContext.state !== "running") throw new Error("Sound needs a table interaction.");
      let loading = buffers.get(url);
      if (!loading) {
        loading = fetch(url).then(async (response) => {
          if (!response.ok) throw new Error("Sound unavailable.");
          return audioContext.decodeAudioData(await response.arrayBuffer());
        });
        buffers.set(url, loading);
        void loading.catch(() => buffers.delete(url));
      }
      const buffer = await loading;
      if (ownGeneration !== generation) return;
      duration = buffer.duration;
      source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext.destination);
      started = audioContext.currentTime - position;
      source.onended = () => {
        source?.disconnect();
        source = undefined;
        position = duration;
        events.dispatchEvent(new Event("ended"));
      };
      source.start(0, position);
    },
    pause() {
      generation++;
      if (source) {
        position = context ? Math.min(duration, context.currentTime - started) : position;
        source.onended = null;
        source.stop();
        source.disconnect();
        source = undefined;
      }
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events)
  };
}
