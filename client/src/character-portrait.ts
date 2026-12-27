import { api } from "./api";

// Gallery choices and local files use the same permission, quota and storage path.
export async function uploadCharacterPortrait<C>(roomId: number, characterId: number, file: File) {
  const body = new FormData();
  body.append("file", file);
  const result = await api<{ character: C }>(`/api/rooms/${roomId}/characters/${characterId}/portrait`, {
    method: "POST",
    body
  });
  return result.character;
}
