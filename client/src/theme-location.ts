// Preserve simulation identity and the open section when entering or leaving recovery.
export function themeModeHref(enabled: boolean, current = window.location.href) {
  const url = new URL(current);
  if (enabled) url.searchParams.set("safeTheme", "1");
  else url.searchParams.delete("safeTheme");
  return url.pathname + url.search + url.hash;
}

// Canonical room paths replace only the legacy room parameter. The destination
// owns any new room or player identity. All other query parameters travel.
export function canonicalRoomHref(path: string, current = window.location.href) {
  const url = new URL(current);
  const destination = new URL(path, url);
  url.searchParams.delete("room");
  for (const [key, value] of destination.searchParams) url.searchParams.set(key, value);
  return destination.pathname + url.search + url.hash;
}
