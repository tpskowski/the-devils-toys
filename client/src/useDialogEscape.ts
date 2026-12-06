import { useCallback, useLayoutEffect, useRef } from "react";

interface Layer {
  element: HTMLElement;
  dismiss: () => void;
}

const layers: Layer[] = [];

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.repeat || event.isComposing) return;
  // A native modal owns Escape through its cancel event.
  if (document.querySelector("dialog:modal")) return;
  event.preventDefault();
  layers.at(-1)?.dismiss();
}

/** Attach to the element while its dialog is open, including inside portals. */
export function useDialogEscape(dismiss: () => void) {
  const latest = useRef(dismiss);
  useLayoutEffect(() => {
    latest.current = dismiss;
  }, [dismiss]);

  return useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const layer = { element, dismiss: () => latest.current() };
    // React attaches child refs first when a parent and child mount together.
    const child = layers.findIndex((entry) => element.contains(entry.element));
    layers.splice(child < 0 ? layers.length : child, 0, layer);
    if (layers.length === 1) window.addEventListener("keydown", onKeyDown);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
