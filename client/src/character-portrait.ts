import { api } from "./api";

// Gallery choices and local files use the same permission, quota and storage path.
export async function uploadCharacterPortrait<C>(roomId: number, characterId: number, file: File, revision?: string) {
  const body = new FormData();
  body.append("file", file);
  const result = await api<{ character: C }>(`/api/rooms/${roomId}/characters/${characterId}/portrait`, {
    method: "POST",
    headers: portraitHeaders(revision),
    body
  });
  return result.character;
}

export function portraitHeaders(revision?: string) {
  return revision ? { "X-Creation-Revision": revision } : undefined;
}
