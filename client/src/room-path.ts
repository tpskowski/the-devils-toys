export function roomPath(room: { slug: string }): string {
  return `/rooms/${encodeURIComponent(room.slug)}`;
}

export function roomSlugFromPath(path: string): string | undefined {
  if (!path.startsWith("/rooms/")) return undefined;
  try {
    return decodeURIComponent(path.slice("/rooms/".length).replace(/\/$/, ""));
  } catch {
    return "";
  }
}
