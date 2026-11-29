import type { MeterSpinAudio } from "./meter-check-audio";
/** A spin follows the audio playhead, including buffering. Cancellation never adds a bullet. */
export function playMeterSpin(
  audio: MeterSpinAudio | null,
  progress: (fraction: number) => void,
  complete: () => void,
  audioUnavailable?: () => void
): () => void {
  let stopped = false;
  let frame = 0;
  let watchdog = 0;
  let fallbackStarted: number | undefined;
  let lastTime = -1;
  const cleanup = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    window.clearTimeout(watchdog);
    if (audio) {
      audio.removeEventListener("ended", finish);
      audio.removeEventListener("error", fallback);
      audio.removeEventListener("pause", fallback);
      audio.pause();
    }
  };
  const finish = () => {
    if (stopped) return;
    cleanup();
    progress(1);
    complete();
  };
  const fallback = () => {
    if (stopped || fallbackStarted !== undefined) return;
    fallbackStarted = performance.now();
    if (audio) audioUnavailable?.();
    window.clearTimeout(watchdog);
    audio?.pause();
  };
  const tick = (now: number) => {
    if (stopped) return;
    if (fallbackStarted !== undefined) {
      const fraction = Math.min(1, (now - fallbackStarted) / 800);
      progress(fraction);
      if (fraction === 1) return finish();
    } else if (audio) {
      if (Number.isFinite(audio.duration) && audio.duration > 0)
        progress(Math.min(1, audio.currentTime / audio.duration));
      if (audio.currentTime !== lastTime) {
        lastTime = audio.currentTime;
        window.clearTimeout(watchdog);
        // A failed load or permanently stalled stream must not lock the sheet.
        watchdog = window.setTimeout(fallback, 10000);
      }
    }
    frame = requestAnimationFrame(tick);
  };
  if (audio) {
    audio.currentTime = 0;
    audio.addEventListener("ended", finish);
    audio.addEventListener("error", fallback);
    audio.addEventListener("pause", fallback);
    // Called synchronously from the click/keyboard gesture for autoplay policies.
    try {
      void audio.play().catch(fallback);
    } catch {
      fallback();
    }
  } else fallback();
  frame = requestAnimationFrame(tick);
  return cleanup;
}
