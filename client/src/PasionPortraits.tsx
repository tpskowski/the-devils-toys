import { useLayoutEffect, useRef, useState } from "react";
import { Check, ScanFace, X } from "lucide-react";
import { uploadCharacterPortrait } from "./character-portrait";
import { api } from "./api";
import { castProfiles, twinBook } from "./pasion";
import "./Pasion.css";

const files = import.meta.glob<string>("./assets/pasion-portraits/*.webp", {
  eager: true,
  import: "default",
  query: "?url&no-inline"
});
const gallery = Object.entries(files)
  .map(([path, src]) => {
    const file = path.split("/").pop()!;
    const id = Number(file.slice(0, 2));
    const name = file.slice(3, -5).replaceAll("-", " ");
    return { id, src, name, filename: "tdt-pasion-" + id + ".webp" };
  })
  .sort((a, b) => a.id - b.id);

export function bookPortrait(book: string) {
  return gallery.find((p) => p.id === castProfiles.get(book)?.portrait);
}

export function pasionPortraitChoices(book: string) {
  if (book === twinBook) return [];
  const original = bookPortrait(book);
  return [...(original ? [original] : []), ...gallery.filter((p) => p.id <= 25)];
}

export function needsBookPortrait(character: CastMember, book: string) {
  const file = character.portraitFilename ?? "";
  if (!character.portraitUrl) return true;
  return (
    file.startsWith("tdt-twin-") ||
    (gallery.some((p) => p.id > 25 && p.filename === file) && bookPortrait(book)?.filename !== file)
  );
}

// An explicit upload or alternative portrait stays with its owner across playbook edits.
export async function syncPasionPortrait<C extends CastMember>(
  roomId: number,
  character: C,
  initial = false
): Promise<C> {
  const role = String(character.sheet.playbook ?? "");
  if (role === twinBook && gallery.some((p) => p.filename === character.portraitFilename)) {
    const result = await api<{ character: C }>("/api/rooms/" + roomId + "/characters/" + character.id + "/portrait", {
      method: "DELETE"
    });
    return result.character;
  }
  const portrait = bookPortrait(role);
  if (portrait && (initial || character.portraitUrl) && needsBookPortrait(character, role)) {
    return saveStarPortrait<C>(roomId, character.id, portrait);
  }
  return character;
}

export function StarPortrait({ book, src }: { book: string; src?: string | null }) {
  const url = src || bookPortrait(book)?.src;
  return url ? (
    <img src={url} alt="" />
  ) : book === twinBook ? (
    <svg className="pasion-mystery" viewBox="0 0 100 100" aria-hidden="true">
      <path
        fill="currentColor"
        d="M42 67C42 47 64 42 64 25C64 10 38 11 34 24C47 23 44 41 33 40C14 39 24 6 54 6C70 6 82 15 79 30C76 48 51 48 49 67ZM45 91C42 87 32 82 35 76Q39 69 45 75Q53 69 56 76C58 82 49 88 45 91Z"
      />
    </svg>
  ) : (
    <ScanFace aria-hidden="true" />
  );
}

export interface CastMember {
  id: number;
  name: string;
  sheet: Record<string, unknown>;
  portraitUrl: string | null;
  portraitFilename?: string | null;
  creation?: unknown;
}

export function twinChoices(cast: readonly CastMember[], self: number) {
  return cast.flatMap((member) => {
    if (member.id === self || member.creation) return [];
    const src = member.portraitUrl || bookPortrait(String(member.sheet.playbook))?.src;
    if (!src) return [];
    return [{ id: member.id, name: member.name, src, filename: "tdt-twin-" + member.id + ".webp" }];
  });
}

async function mirroredPortrait(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not mirror the portrait.");
  context.translate(canvas.width, 0);
  context.scale(-1, 1);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The portrait could not be saved."));
      },
      "image/webp",
      0.94
    )
  );
}

export async function saveStarPortrait<C>(
  roomId: number,
  characterId: number,
  choice: (typeof gallery)[number],
  mirror = false
) {
  let blob: Blob;
  if (mirror) blob = await mirroredPortrait(choice.src);
  else {
    const response = await fetch(choice.src);
    if (!response.ok) throw new Error("Could not load that portrait. Please try again.");
    blob = await response.blob();
  }
  const filename = blob.type === "image/png" ? choice.filename.replace(/\.webp$/, ".png") : choice.filename;
  return uploadCharacterPortrait<C>(roomId, characterId, new File([blob], filename, { type: blob.type }));
}

type PortraitChoice = (typeof gallery)[number];

export function PasionPortraitGrid({
  book,
  character,
  cast = [],
  saving,
  disabled,
  onSelect
}: {
  book: string;
  character: CastMember;
  cast?: readonly CastMember[];
  saving: string;
  disabled: boolean;
  onSelect: (choice: PortraitChoice) => void;
}) {
  const twin = book === twinBook;
  const choices = twin ? twinChoices(cast, character.id) : pasionPortraitChoices(book);
  const selected =
    !twin && needsBookPortrait(character, book) ? bookPortrait(book)?.filename : character.portraitFilename;
  return (
    <div className="pasion-gallery-grid" aria-busy={!!saving}>
      {choices.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={selected === item.filename}
          disabled={disabled}
          onClick={() => onSelect(item)}
        >
          <img alt="" src={item.src} className={twin ? "pasion-reflected" : undefined} />
          {selected === item.filename && <Check aria-hidden="true" size={18} />}
          <span>{saving === item.filename ? "Saving…" : item.name}</span>
          {twin && <small>{String(cast.find((c) => c.id === item.id)?.sheet.playbook || "Cast member")}</small>}
        </button>
      ))}
      {!choices.length && (
        <p>
          {twin
            ? "No other cast portraits are available yet. Ask your twin to finish their character, set a portrait and make the character active in this room. You can return here later."
            : "The portrait gallery is unavailable. You can still upload a picture from your sheet."}
        </p>
      )}
    </div>
  );
}

export function PasionPortraitPicker<C extends CastMember>({
  roomId,
  character,
  book,
  cast = [],
  onCharacter,
  onClose
}: {
  roomId: number;
  character: C;
  book: string;
  cast?: readonly CastMember[];
  onCharacter: (character: C) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const twin = book === twinBook;
  const title = twin ? "Pick your twin" : "Pick a portrait";
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function select(item: (typeof gallery)[number]) {
    if (saving) return;
    setSaving(item.filename);
    setError("");
    try {
      onCharacter(await saveStarPortrait<C>(roomId, character.id, item, twin));
      onClose();
    } catch (cause) {
      setError((cause as Error).message || "Could not load that portrait. Try again.");
      setSaving("");
    }
  }
  return (
    <dialog
      ref={dialog}
      className={twin ? "pasion-dialog pasion-gallery pasion-twins" : "pasion-dialog pasion-gallery"}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!saving) onClose();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (!saving && e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <header className="pasion-heading">
        <small>{book || "Pasión de las Pasiones"}</small>
        <h2>{title}</h2>
        <p>
          {twin
            ? "Choose a willing cast member. You’re seeing their mirrored portrait. Pick them again if their portrait changes."
            : "Choose a face for your character. You can change it on your sheet."}
        </p>
        <button
          type="button"
          className="pasion-close"
          disabled={!!saving}
          aria-label="Close portrait picker"
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      {error && (
        <p className="pasion-error" role="alert">
          {error}
        </p>
      )}
      <PasionPortraitGrid
        book={book}
        character={character}
        cast={cast}
        saving={saving}
        disabled={!!saving}
        onSelect={select}
      />
    </dialog>
  );
}

export function PasionInvitation({
  label,
  busy,
  onStart,
  onDismiss,
  onChooseExisting
}: {
  label: string;
  busy: boolean;
  onStart: () => void;
  onDismiss?: () => void;
  onChooseExisting?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    node.querySelector<HTMLButtonElement>(".pasion-primary")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  const invite = (
    <div className="pasion-invite">
      <div className="pasion-lineup" aria-hidden="true">
        {["El Caballero", "La Belleza", "La Doña"].map((book) => (
          <div key={book}>
            <StarPortrait book={book} />
          </div>
        ))}
      </div>
      <div className="pasion-credits">
        <small>Opening credits</small>
        <h2 id="pasion-invite-title">Pasión de las Pasiones</h2>
        <p id="pasion-invite-copy">
          Who will you be when the cameras roll? Choose a playbook and tell us what happened last time.
        </p>
        <button type="button" disabled={busy} className="pasion-primary" onClick={onStart}>
          {label}
        </button>
        {onChooseExisting && (
          <button type="button" className="pasion-link" disabled={busy} onClick={onChooseExisting}>
            Choose an existing character
          </button>
        )}
      </div>
    </div>
  );
  if (!onDismiss) return invite;
  return (
    <dialog
      ref={dialog}
      className="pasion-dialog pasion-entry"
      aria-labelledby="pasion-invite-title"
      aria-describedby="pasion-invite-copy"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onDismiss();
      }}
      onMouseDown={(e) => {
        if (!busy && e.target === e.currentTarget) {
          e.preventDefault();
          onDismiss();
        }
      }}
    >
      {invite}
      <button
        className="pasion-close"
        type="button"
        aria-label="Maybe later"
        title="Maybe later"
        onClick={onDismiss}
        disabled={busy}
      >
        <X />
      </button>
    </dialog>
  );
}
