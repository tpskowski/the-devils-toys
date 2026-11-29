const featNames = {
  "cash-flow": "Cash Flow",
  "always-prepared": "Always Prepared",
  "ill-make-a-phone-call": "I’ll Make a Phone Call",
  "car-jump": "Car Jump",
  "crazy-stunt": "Crazy Stunt",
  "full-throttle": "Full Throttle!",
  combo: "Combo",
  "punch-reload": "Punch Reload"
} as const;

type CoreHeroFeat = keyof typeof featNames;

function foldedFeat(name: string) {
  return name.trim().toLowerCase().replace(/['’!]/g, "").replace(/\s+/g, " ");
}

export function hasCoreHeroFeat(sheet: Readonly<Record<string, unknown>>, feat: CoreHeroFeat) {
  if (!Array.isArray(sheet.feats)) return false;
  const title = foldedFeat(featNames[feat]);
  return sheet.feats.some((entry: unknown) => {
    if (typeof entry === "string") return foldedFeat(entry) === title || entry.endsWith(`/core/feat/${feat}`);
    if (!entry || typeof entry !== "object") return false;
    const { catalogueId, title: recordedTitle } = entry as Record<string, unknown>;
    return typeof catalogueId === "string"
      ? catalogueId.endsWith(`/core/feat/${feat}`)
      : typeof recordedTitle === "string" && foldedFeat(recordedTitle) === title;
  });
}

export type CoreContactRequest =
  | { kind: "cash"; amount: number; contact: string }
  | { kind: "information" | "favor" | "ride"; detail: string; contact: string };

export interface CoreFeatView {
  revision: number;
  session?: { name: string; grants: { hero: string; cash: number }[] };
  cashFlow?: { id: number; name: string; cash: number }[];
  yourHero?: { adrenaline: number; alwaysPrepared: boolean; phoneCall: boolean };
  contacts: { id: string; hero: string; request: CoreContactRequest }[];
}
