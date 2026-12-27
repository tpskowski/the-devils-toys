// Silent MPEG frames exercise the real upload and duration paths.
export async function audioRoom(h, frames = 80) {
  const gm = await h.setup("MusicAdmin", "music-admin-password");
  const { key } = await h.request(
    "/api/account/cli-keys",
    {
      method: "POST",
      headers: { ...gm.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(gm.account.id) },
      body: JSON.stringify({ label: "Audio tools", days: 1 })
    },
    201
  );
  const cli = { authorization: "Bearer " + key, "content-type": "application/json" };
  const send = (method, path, body, expected = 200, headers = cli) =>
    h.request(path, { method, headers, body: JSON.stringify(body) }, expected);
  const { room } = await send("POST", "/api/rooms", { name: "Sound check", system: "toybox" }, 201);
  const base = "/api/rooms/" + room.id;
  const audio = base + "/audio";
  const enabled = (musicEnabled) => send("PATCH", base, { musicEnabled }, 204);
  await enabled(true);
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0]);
  // Empty MPEG frames have a known duration. No samples from any recording.
  const silence = Buffer.concat(Array(frames).fill(frame));
  async function upload(name, data = silence) {
    const body = new FormData();
    body.append("file", new Blob([data], { type: "audio/mpeg" }), name + ".mp3");
    return (await h.request(audio, { method: "POST", headers: { authorization: cli.authorization }, body }, 201)).track
      .id;
  }
  const one = await upload("First");
  const two = await upload("Second");
  const three = await upload("Third");
  return { gm, cli, room, audio, send, base, enabled, one, two, three, upload };
}
