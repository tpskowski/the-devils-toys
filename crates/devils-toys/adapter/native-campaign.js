export async function streamNativeCampaign(_bin, req, res, roomId, plan) {
  const { files, filename, warnings } = plan();
  for (const warning of warnings)
    native("event", { level: "warn", message: "Campaign export warning", data: { roomId, warning } });
  res.type("application/zip").attachment(filename);
  res.output.export = { files, roomId };
}
