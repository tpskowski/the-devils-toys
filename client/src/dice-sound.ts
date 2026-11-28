const soundUrl = new URL("./assets/dice-roll.mp3", import.meta.url).href;

/** One voice for the visible dice queue; blocked audio never delays a roll. */
export class DiceRollSound {
  private context?: AudioContext;
  private gain?: GainNode;
  private buffer?: Promise<AudioBuffer | undefined>;
  private source?: AudioBufferSourceNode;
  private generation = 0;
  private disposed = false;

  // Called during a pointer/key gesture so mobile browsers can unlock audio.
  prepare = () => {
    if (this.disposed || typeof AudioContext === "undefined") return;
    try {
      const context = (this.context ??= new AudioContext());
      if (!this.gain) {
        this.gain = context.createGain();
        this.gain.gain.value = 0.6;
        this.gain.connect(context.destination);
      }
      if (context.state === "suspended") void context.resume().catch(() => {});
      this.buffer ??= fetch(soundUrl)
        .then((response) => {
          if (!response.ok) throw new Error("Dice sound unavailable");
          return response.arrayBuffer();
        })
        .then((bytes) => context.decodeAudioData(bytes))
        .catch(() => {
          this.buffer = undefined;
          return undefined;
        });
    } catch {
      // Audio is optional, including on devices without a usable audio context.
    }
  };

  async play() {
    this.stop();
    this.prepare();
    const generation = this.generation;
    const buffer = await this.buffer;
    const context = this.context;
    // Do not queue a blocked sound to play on some later, unrelated gesture.
    if (this.disposed || generation !== this.generation || !buffer || context?.state !== "running") return;
    try {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gain!);
      source.onended = () => {
        source.disconnect();
        if (this.source === source) this.source = undefined;
      };
      this.source = source;
      source.start();
    } catch {
      this.stop();
    }
  }

  stop() {
    this.generation++;
    if (!this.source) return;
    try {
      this.source.stop();
    } catch {
      // A source whose start failed may already be stopped.
    }
    this.source.disconnect();
    this.source = undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.gain?.disconnect();
    void this.context?.close().catch(() => {});
  }
}
