import type { ThemePackage } from "./theme-bundle.js";

// Keep only the validated preview. No extraction directories or client CSS
// round trips. Expiry and eviction never affect an installed copy.
const pending = new Map<string, { owner: number; bundle: ThemePackage; timer: NodeJS.Timeout }>();
export function forgetPreview(owner: number, hash: string) {
  const key = owner + ":" + hash;
  clearTimeout(pending.get(key)?.timer);
  pending.delete(key);
}
export function stageTheme(owner: number, bundle: ThemePackage) {
  const hash = bundle.theme.design!.hash;
  forgetPreview(owner, hash);
  if (pending.size >= 4) {
    const first = pending.values().next().value!;
    forgetPreview(first.owner, first.bundle.theme.design!.hash);
  }
  const timer = setTimeout(() => forgetPreview(owner, hash), 10 * 60_000).unref();
  pending.set(owner + ":" + hash, { owner, bundle, timer });
}
export function stagedTheme(owner: number, hash: string) {
  const item = pending.get(owner + ":" + hash);
  if (!item) throw new Error("Theme preview expired. Preview the bundle again.");
  return item.bundle;
}
export function previewAsset(owner: number, hash: string) {
  for (const item of pending.values())
    if (item.owner === owner) {
      const asset = item.bundle.assets.find((a) => a.hash === hash);
      if (asset) return asset;
    }
}
