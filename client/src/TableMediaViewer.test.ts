import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mapLegendForSelection, TableMediaViewer } from "./TableMediaViewer";

function renderViewer(wikiEnabled: boolean) {
  return renderToStaticMarkup(
    createElement(TableMediaViewer, {
      roomId: 1,
      accountId: 1,
      media: { map: null, scene: null, references: [], library: [] },
      isGm: true,
      pings: [],
      encounterEnabled: false,
      onManage() {},
      onPing() {},
      mapNotationEnabled: false,
      mapNotationSyncRevision: 0,
      wikiEnabled,
      wikiRevision: 0,
      rulesPage: createElement("div", null, "Full rulebook content")
    })
  );
}

describe("map legend selection", () => {
  it("does not dereference an empty active map when the Maps tab has no map", () => {
    expect(mapLegendForSelection(null, undefined)).toBeNull();
  });
});

describe("main table tabs", () => {
  it("defers rendering the full rulebook on opening the room", () => {
    const html = renderViewer(true);
    expect(html).toContain('aria-label="Rules"');
    expect(html).not.toContain("Full rulebook content");
  });

  it("shows Wiki as a primary tab only when the room enables it", () => {
    const enabled = renderViewer(true);
    expect(enabled).toContain('aria-label="Wiki"');
    expect(enabled.indexOf('aria-label="Wiki"')).toBeGreaterThan(enabled.indexOf('aria-label="Rules"'));
    expect(renderViewer(false)).not.toContain('aria-label="Wiki"');
  });
});
