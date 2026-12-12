import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { parseTheme } from "@devils-toys/shared";
import harbor from "../../fixtures/harbor.theme.json";
import { DesignPreview } from "./ThemeDesign";
import { RoomConfigCampaign } from "./RoomConfigCampaign";
import { CreatePlayer } from "./App";
import { canonicalRoomHref, themeModeHref } from "./theme-location";
import { playerPreviewUrl } from "./player-preview";

it("shows the local dice-only preview from the lightweight catalogue", () => {
  const preview = "/api/theme-assets/" + "a".repeat(64);
  const theme = {
    ...parseTheme(harbor),
    room: undefined,
    designRef: { hash: "f".repeat(64), version: "1", compiler: 1, preview }
  };
  const markup = renderToStaticMarkup(<DesignPreview theme={theme} />);
  expect(markup).toContain(preview);
  expect(markup).not.toContain("iframe");
});
it("keeps the full campaign import and player invitation forms outside theme scope", () => {
  const campaign = renderToStaticMarkup(<RoomConfigCampaign roomId={1} onImported={() => {}} />);
  const invite = renderToStaticMarkup(<CreatePlayer roomId={1} onClose={() => {}} />);
  expect(campaign).toMatch(/<div[^>]*data-theme-protected[^>]*class="campaign-panel"/);
  expect(invite).toMatch(/<form[^>]*data-theme-protected/);
});
it("keeps simulation identity and the current fragment through safe mode and canonicalization", () => {
  const origin = "https://table.test";
  const preview = playerPreviewUrl({ id: 13, slug: "crew" }, "21");
  const normal = preview + "&extra=1#chat";
  const safe = themeModeHref(true, origin + normal);
  expect(safe).toBe(preview + "&extra=1&safeTheme=1#chat");
  expect(canonicalRoomHref(preview, origin + safe)).toBe(safe);
  expect(themeModeHref(false, origin + safe)).toBe(normal);
  expect(canonicalRoomHref("/rooms/crew", origin + "/?room=13&safeTheme=1#chat")).toBe("/rooms/crew?safeTheme=1#chat");
  expect(canonicalRoomHref("/config?room=14", origin + "/config?room=13&safeTheme=1#campaign")).toBe(
    "/config?safeTheme=1&room=14#campaign"
  );
});
