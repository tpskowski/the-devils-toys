import type { CSSProperties } from "react";

// Presentation only. Unknown values do not acquire a made-up level.
export function meterStyle(value: unknown, maximum: unknown, health = false) {
  if (
    typeof value !== "number" ||
    typeof maximum !== "number" ||
    !Number.isFinite(value) ||
    !Number.isFinite(maximum) ||
    maximum <= 0
  )
    return {};
  const fraction = Math.min(1, Math.max(0, value / maximum));
  const level = fraction === 0 ? "empty" : fraction <= 0.25 ? "low" : fraction === 1 ? "full" : "normal";
  return {
    "data-level": level,
    "data-health": health ? (fraction <= 0.25 ? "critical" : fraction <= 0.5 ? "low" : "normal") : undefined,
    style: {
      "--progress": fraction,
      "--resource-percent": fraction * 100 + "%",
      ...(health ? { "--health-percent": fraction * 100 + "%" } : {})
    } as CSSProperties
  };
}
