import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LibraryModal } from "./LibraryModal";

it("loads cached reference thumbnails lazily in the Library grid", () => {
  const thumbnailUrl = "/api/media/1/thumbnail?v=reference-image";
  const url = "/api/media/1/file?v=reference-image";
  const html = renderToStaticMarkup(
    <LibraryModal
      roomId={1}
      media={{
        map: null,
        scene: null,
        references: [],
        library: [
          {
            id: 1,
            roomId: 1,
            kind: "reference",
            filename: "reference.png",
            mimeType: "image/png",
            size: 800_000,
            visible: false,
            createdAt: "2026-01-01T00:00:00Z",
            url,
            thumbnailUrl
          }
        ]
      }}
      wikiEnabled={false}
      wikiRevision={0}
      onChanged={async () => {}}
      onClose={() => {}}
    />
  );

  expect(html).toMatch(/<img[^>]+loading="lazy"[^>]+decoding="async"/);
  expect(html).toContain(`src="${thumbnailUrl}"`);
  expect(html).not.toContain(url);
});
