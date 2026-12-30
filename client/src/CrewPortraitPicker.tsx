import { useLayoutEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { uploadCharacterPortrait } from "./character-portrait";
import "./CrewPortraitPicker.css";

interface Portrait {
  name: string;
  filename: string;
  src: string;
}

const files = import.meta.glob<string>("./assets/crew-portraits/*.webp", {
  eager: true,
  import: "default",
  query: "?url"
});

const catalogue = Object.entries(files).map(([path, src]) => {
  const filename = path.split("/").pop()!;
  const alias = filename.slice(0, -5).split("-").pop()!;
  return { filename: "tdt-crew-" + filename, src, name: alias[0].toUpperCase() + alias.slice(1) };
});
const alternatives = catalogue
  .filter((item) => !item.filename.startsWith("tdt-crew-role-"))
  .sort((a, b) => a.filename.localeCompare(b.filename));

// Previously selected gallery images are stored as uploads. Show the current print in the crew UI.
export function crewPortraitSource(filename: string | null | undefined, url: string) {
  return catalogue.find((item) => item.filename === filename)?.src ?? url;
}

export function crewRolePortrait(role: string) {
  const key = role.replace(/^The /, "").toLowerCase().replaceAll(" ", "-");
  const item = catalogue.find((entry) => entry.filename === "tdt-crew-role-" + key + ".webp");
  return item ? { ...item, name: role } : undefined;
}

export function crewPortraitChoices(role: string) {
  const original = crewRolePortrait(role);
  return original ? [original, ...alternatives] : alternatives;
}

export async function selectCrewPortrait<C>(
  roomId: number,
  character: { id: number; creationRevision?: string },
  portrait: Portrait
) {
  const response = await fetch(portrait.src);
  if (!response.ok) throw new Error("Couldn't load that portrait. Try again.");
  const file = new File([await response.blob()], portrait.filename, { type: "image/webp" });
  return uploadCharacterPortrait<C>(roomId, character.id, file, character.creationRevision);
}

// Only the gallery's role portraits follow the role. Leave other artwork and uploads alone.
export async function syncCrewPortrait<
  C extends { id: number; sheet: Record<string, unknown>; portraitFilename?: string | null }
>(roomId: number, character: C): Promise<C> {
  const filename = character.portraitFilename;
  if (!filename?.startsWith("tdt-crew-role-") || !catalogue.some((entry) => entry.filename === filename))
    return character;
  const next = crewRolePortrait(String(character.sheet.role ?? ""));
  return next && next.filename !== filename ? selectCrewPortrait<C>(roomId, character, next) : character;
}

export function CrewPortraitPicker<C extends { id: number; portraitFilename?: string | null }>({
  roomId,
  character,
  role,
  onCharacter,
  onClose
}: {
  roomId: number;
  character: C;
  role: string;
  onCharacter: (character: C) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const choices = crewPortraitChoices(role);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  async function choose(portrait: Portrait) {
    if (saving) return;
    if (character.portraitFilename === portrait.filename) return onClose();
    setSaving(portrait.name);
    setError("");
    try {
      onCharacter(await selectCrewPortrait<C>(roomId, character, portrait));
      onClose();
    } catch (cause) {
      setSaving("");
      setError((cause as Error).message);
    }
  }

  return (
    <dialog
      className="crew-gallery"
      ref={dialog}
      aria-label="Pick a portrait"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onClose();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget && !saving) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <header>
        <div>
          <span>Boy Problems &nbsp; / &nbsp; {choices.length} portraits</span>
          <h2>Pick a portrait</h2>
        </div>
        <button
          type="button"
          title="Close"
          aria-label="Close portrait picker"
          disabled={Boolean(saving)}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="crew-gallery-grid" aria-busy={Boolean(saving)}>
        {choices.map((portrait, index) => {
          const selected = portrait.filename === character.portraitFilename;
          return (
            <button
              type="button"
              key={portrait.filename}
              aria-pressed={selected}
              disabled={Boolean(saving)}
              onClick={() => void choose(portrait)}
            >
              <img alt="" src={portrait.src} loading={index < 12 ? "eager" : "lazy"} width="512" height="512" />
              <span>{saving === portrait.name ? "Saving…" : portrait.name}</span>
              {selected && <Check size={20} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </dialog>
  );
}
