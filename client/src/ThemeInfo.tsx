import type { CSSProperties } from "react";
import type { DiceAppearance, ThemeId } from "@devils-toys/shared";
import { packagedTexture, diceTexturePreviewStyle } from "./dice-texture-assets";

export function ThemeInfo({
  theme,
  name,
  appearance,
  detail
}: {
  theme?: ThemeId;
  name: string;
  appearance?: DiceAppearance;
  detail?: string;
}) {
  return (
    <span className={`appearance-theme-info${appearance && theme ? " with-die" : ""}`}>
      {theme && <span className={`appearance-swatch theme-${theme}`} aria-hidden="true" />}
      {appearance && <DiePreview appearance={appearance} />}
      <span className="appearance-theme-name">
        {name}
        {detail && <small>{detail}</small>}
      </span>
    </span>
  );
}

function DiePreview({ appearance }: { appearance: DiceAppearance }) {
  const textureStyle = diceTexturePreviewStyle(appearance.texture);
  if (textureStyle)
    return (
      <span className="appearance-die appearance-die-textured" aria-hidden="true" style={textureStyle}>
        {packagedTexture(appearance.texture) && <span style={{ color: appearance.ink }}>20</span>}
      </span>
    );
  return (
    <span
      className="appearance-die"
      aria-hidden="true"
      style={
        {
          "--die-body": appearance.body,
          "--die-ink": appearance.ink,
          "--die-accent": appearance.accent
        } as CSSProperties
      }
    >
      <span>20</span>
    </span>
  );
}
