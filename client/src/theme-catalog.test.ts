import { afterEach, expect, it, vi } from "vitest";
import { handleThemeEvent, watchInstalledThemes } from "@devils-toys/shared";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("reloads on a live change or reconnect and discards out-of-order replies", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval, clearInterval }));
  const theme = {
    id: "installed-test",
    name: "Amber",
    dice: { body: "#112233", ink: "#ffffff", accent: "#ff9900", finish: "matte" as const }
  };
  let release!: (response: Response) => void;
  const earlier = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const fetchThemes = vi
    .fn()
    .mockReturnValueOnce(earlier)
    .mockResolvedValueOnce(Response.json([theme]))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", fetchThemes);
  const update = vi.fn();
  const stop = watchInstalledThemes(update, []);
  try {
    expect(handleThemeEvent("room-updated")).toBe(false);
    handleThemeEvent("ready");
    handleThemeEvent("themes-updated");
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith([theme]));
    release(Response.json([{ ...theme, name: "Old" }]));
    await vi.advanceTimersByTimeAsync(1);
    expect(update).toHaveBeenCalledTimes(1);
    handleThemeEvent("ready");
    await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith([]));
  } finally {
    stop();
  }
  handleThemeEvent("themes-updated");
  expect(fetchThemes).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
