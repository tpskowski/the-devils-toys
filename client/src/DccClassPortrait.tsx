import type { CSSProperties } from "react";

export function DccClassPortrait({
  classKey,
  caption,
  illustration
}: {
  classKey: string;
  caption?: string;
  illustration?: string;
}) {
  if (!illustration && !caption) return null;
  return (
    <>
      {illustration && (
        <i
          className="dcc-class-portrait"
          aria-hidden="true"
          style={{ "--class-art": `url("data:image/png;base64,${illustration}")` } as CSSProperties}
        />
      )}
      <small className="dcc-class-caption" id={`dcc-caption-${classKey}`}>
        {caption}
      </small>
    </>
  );
}
