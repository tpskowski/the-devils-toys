import { useEffect, useRef, useState } from "react";
import type { BuiltInDie, DiceAppearance, PresentedDie } from "@devils-toys/shared";
import type { DiceRenderer } from "./dice-renderer";

export interface AppearancePreview {
  name: string;
  appearance: DiceAppearance;
}

function usePreviewRenderer() {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<DiceRenderer | undefined>(undefined);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(() => renderer.current?.resize(element.clientWidth, element.clientHeight));
    observer.observe(element);
    return () => {
      observer.disconnect();
      renderer.current?.dispose();
      renderer.current = undefined;
    };
  }, []);
  return { host, renderer };
}

export function AppearanceDicePreview({
  preview,
  definitions
}: {
  preview: AppearancePreview;
  definitions: readonly BuiltInDie[];
}) {
  const { host, renderer } = usePreviewRenderer();
  const [result, setResult] = useState<{ preview: AppearancePreview; dice: PresentedDie[]; animated: boolean }>();
  const current = result?.preview === preview ? result : undefined;

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (window.matchMedia("(max-width: 759px)").matches)
      element.closest(".appearance-preview")?.scrollIntoView({ block: "nearest" });
    let cancelled = false;
    let sample: PresentedDie[] = [];
    const finish = (animated: boolean) => {
      if (!cancelled) setResult({ preview, dice: sample, animated });
    };
    void import("./appearance-dice-roll")
      .then(async ({ rollAppearanceDice }) => {
        if (cancelled) return;
        const { dice, physics } = rollAppearanceDice(Math.random, definitions);
        sample = dice;
        if (!physics) return finish(false);
        const { DiceRenderer } = await import("./dice-renderer");
        if (cancelled) return;
        renderer.current ??= new DiceRenderer(element);
        await renderer.current.play(
          {
            version: 1,
            id: "appearance-preview",
            roomId: 0,
            accountId: 0,
            createdAt: Date.now(),
            seed: 0,
            label: preview.name,
            total: dice.reduce((sum, die) => sum + die.value, 0),
            modifier: 0,
            appearance: preview.appearance,
            dice,
            physics: { ...physics, stepMs: physics.stepMs * 0.65 }
          },
          () => finish(true),
          window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          true
        );
      })
      .catch(() => {
        if (cancelled) return;
        renderer.current?.dispose();
        renderer.current = undefined;
        finish(false);
      });
    return () => {
      cancelled = true;
      renderer.current?.clear();
    };
  }, [preview, definitions, host, renderer]);

  return (
    <section className="appearance-preview" aria-label="Private dice preview">
      <div className="appearance-preview-heading">
        <strong>{preview.name}</strong>
        <span>Only you can see this preview</span>
      </div>
      <div className="appearance-preview-tray">
        <div className="dice-canvas" ref={host} />
        {current && !current.animated && <span>Animation unavailable</span>}
      </div>
      <div className="appearance-preview-results" role="status">
        {current
          ? current.dice.map((die) => (
              <span key={die.definition}>
                {die.definition} <strong>{die.role === "tens" ? String(die.value).padStart(2, "0") : die.value}</strong>
              </span>
            ))
          : "Rolling preview dice…"}
      </div>
      {definitions.includes("d6") && <PreviewD6 appearance={preview.appearance} />}
    </section>
  );
}

function PreviewD6({ appearance }: { appearance: DiceAppearance }) {
  const { host, renderer } = usePreviewRenderer();
  const [failedAppearance, setFailedAppearance] = useState<DiceAppearance>();

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let cancelled = false;
    void import("./dice-renderer")
      .then(async ({ DiceRenderer }) => {
        if (cancelled) return;
        renderer.current ??= new DiceRenderer(element);
        await renderer.current.play(
          {
            version: 1,
            id: "appearance-preview-d6",
            roomId: 0,
            accountId: 0,
            createdAt: Date.now(),
            seed: 0,
            label: "d6 close-up",
            total: 1,
            modifier: 0,
            appearance,
            dice: [{ definition: "d6", shape: 6, face: 0, value: 1, kept: true, group: 0 }],
            // A fixed oblique pose shows three faces without simulating a roll.
            physics: {
              width: 6,
              height: 4,
              radius: 1.35,
              stepMs: 16,
              frames: [
                appearance.texture === "ciruela-v1"
                  ? [0, -0.12, 1.25, 0.1493, -0.4863, -0.8587, -0.0627]
                  : [0, 0, 1.25, 0.37, -0.32, -0.08, 0.87]
              ]
            }
          },
          () => {},
          true,
          true
        );
      })
      .catch(() => {
        if (cancelled) return;
        renderer.current?.dispose();
        renderer.current = undefined;
        setFailedAppearance(appearance);
      });
    return () => {
      cancelled = true;
      renderer.current?.clear();
    };
  }, [appearance, host, renderer]);

  return (
    <div className="appearance-preview-closeup" role="group" aria-label="d6 close-up">
      <div className="appearance-preview-closeup-label">d6 close-up</div>
      <div className="appearance-preview-tray">
        <div className="dice-canvas" ref={host} />
        {failedAppearance === appearance && <span>3D preview unavailable</span>}
      </div>
    </div>
  );
}
