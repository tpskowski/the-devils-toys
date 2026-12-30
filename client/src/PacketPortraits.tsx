import { useLayoutEffect, useRef, useState } from "react";
import { Check, ScanFace, X } from "lucide-react";
import { portraitHeaders, uploadCharacterPortrait } from "./character-portrait";
import { api } from "./api";
import type { ResolvedPacketGuide, PortraitLibrary } from "@devils-toys/shared";
import "./PacketGuide.css";

type Guide = PortraitLibrary & { system: string };
const files = import.meta.glob<string>("./assets/local-portraits/*/*.webp", {
  eager: true,
  import: "default",
  query: "?url&no-inline"
});
function galleryFor(system: string, prefix = "") {
  return Object.entries(files)
    .filter(([path]) => path.split("/").at(-2) === system)
    .map(([path, src]) => {
      const file = path.split("/").pop()!;
      const id = Number(file.slice(0, 2));
      const name = file.slice(3, -5).replaceAll("-", " ");
      return { id, src, name, filename: prefix + id + ".webp" };
    })
    .sort((a, b) => a.id - b.id);
}
type PortraitChoice = ReturnType<typeof galleryFor>[number];
function gallery(guide: Guide) {
  return galleryFor(guide.system, guide.portraitPrefix);
}
export function mirrored(guide: Guide, book: unknown) {
  return !!guide.profiles.find((p) => p.name === book)?.mirror;
}

export function bookPortrait(guide: Guide, book: string) {
  return gallery(guide).find((p) => p.id === guide.profiles.find((profile) => profile.name === book)?.portrait);
}

export function packetPortraitChoices(guide: Guide, book: string) {
  if (mirrored(guide, book)) return [];
  const original = bookPortrait(guide, book);
  return [...(original ? [original] : []), ...gallery(guide).filter((p) => guide.gallery.includes(p.id))];
}

export function needsBookPortrait(guide: Guide, character: CastMember, book: string) {
  const file = character.portraitFilename ?? "";
  if (!character.portraitUrl) return true;
  return (
    file.startsWith("tdt-twin-") ||
    (gallery(guide).some((p) => !guide.gallery.includes(p.id) && p.filename === file) &&
      bookPortrait(guide, book)?.filename !== file)
  );
}

// An explicit upload or alternative portrait stays with its owner across packet edits.
export async function syncPacketPortrait<C extends CastMember>(
  roomId: number,
  character: C,
  guide: Guide,
  initial = false
): Promise<C> {
  const role = String(character.sheet[guide.field] ?? "");
  if (mirrored(guide, role) && gallery(guide).some((p) => p.filename === character.portraitFilename)) {
    const result = await api<{ character: C }>("/api/rooms/" + roomId + "/characters/" + character.id + "/portrait", {
      method: "DELETE",
      headers: portraitHeaders(character.creationRevision)
    });
    return result.character;
  }
  const portrait = bookPortrait(guide, role);
  if (portrait && (initial || character.portraitUrl) && needsBookPortrait(guide, character, role)) {
    return saveStarPortrait<C>(roomId, character, portrait);
  }
  return character;
}

export function StarPortrait({
  src,
  ...props
}: { src?: string | null } & ({ guide: Guide; book: string } | { system: string; preset: number | "mirror" })) {
  const url =
    src ||
    ("guide" in props
      ? bookPortrait(props.guide, props.book)?.src
      : galleryFor(props.system).find((p) => p.id === props.preset)?.src);
  const mirror = "guide" in props ? mirrored(props.guide, props.book) : props.preset === "mirror";
  return url ? (
    <img src={url} alt="" />
  ) : mirror ? (
    <svg className="packet-guide-mystery" viewBox="0 0 100 100" aria-hidden="true">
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
  creationRevision?: string;
  portraitFilename?: string | null;
  creation?: unknown;
}

export function mirrorChoices(guide: Guide, cast: readonly CastMember[], self: number) {
  return cast.flatMap((member) => {
    if (member.id === self || member.creation) return [];
    const src = member.portraitUrl || bookPortrait(guide, String(member.sheet[guide.field]))?.src;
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
  character: CastMember,
  choice: PortraitChoice,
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
  return uploadCharacterPortrait<C>(
    roomId,
    character.id,
    new File([blob], filename, { type: blob.type }),
    character.creationRevision
  );
}

export function PacketPortraitGrid({
  guide,
  book,
  character,
  cast = [],
  saving,
  disabled,
  onSelect
}: {
  guide: Guide;
  book: string;
  character: CastMember;
  cast?: readonly CastMember[];
  saving: string;
  disabled: boolean;
  onSelect: (choice: PortraitChoice) => void;
}) {
  const twin = mirrored(guide, book);
  const choices = twin ? mirrorChoices(guide, cast, character.id) : packetPortraitChoices(guide, book);
  const selected =
    !twin && needsBookPortrait(guide, character, book)
      ? bookPortrait(guide, book)?.filename
      : character.portraitFilename;
  return (
    <div className="packet-guide-gallery-grid" aria-busy={!!saving}>
      {choices.map((item) => (
        <button
          type="button"
          key={item.id}
          aria-pressed={selected === item.filename}
          disabled={disabled}
          onClick={() => onSelect(item)}
        >
          <img alt="" src={item.src} className={twin ? "packet-guide-reflected" : undefined} />
          {selected === item.filename && <Check aria-hidden="true" size={18} />}
          <span>{saving === item.filename ? "Saving…" : item.name}</span>
          {twin && <small>{String(cast.find((c) => c.id === item.id)?.sheet[guide.field] || "Cast member")}</small>}
        </button>
      ))}
      {!choices.length && (
        <p>
          {twin
            ? "No other cast portraits are available yet. Ask another player to finish their character, set a portrait and make the character active in this room. You can return here later."
            : "The portrait gallery is unavailable. You can still upload a picture from your sheet."}
        </p>
      )}
    </div>
  );
}

export function PacketPortraitPicker<C extends CastMember>({
  roomId,
  character,
  guide,
  book,
  cast = [],
  onCharacter,
  onClose
}: {
  roomId: number;
  character: C;
  guide: Guide;
  book: string;
  cast?: readonly CastMember[];
  onCharacter: (character: C) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const twin = mirrored(guide, book);
  const title = twin ? (guide.mirrorLabel ?? "Mirror a portrait") : "Pick a portrait";
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  async function select(item: PortraitChoice) {
    if (saving) return;
    setSaving(item.filename);
    setError("");
    try {
      onCharacter(await saveStarPortrait<C>(roomId, character, item, twin));
      onClose();
    } catch (cause) {
      setError((cause as Error).message || "Could not load that portrait. Try again.");
      setSaving("");
    }
  }
  return (
    <dialog
      data-appearance={guide.appearance ?? "theme"}
      ref={dialog}
      className={
        twin
          ? "packet-guide-dialog packet-guide-gallery packet-guide-twins"
          : "packet-guide-dialog packet-guide-gallery"
      }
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
      <header className="packet-guide-heading">
        <small>{book || guide.title}</small>
        <h2>{title}</h2>
        <p>
          {twin
            ? "Choose a willing cast member. You’re seeing their mirrored portrait. Pick them again if their portrait changes."
            : "Choose a face for your character. You can change it on your sheet."}
        </p>
        <button
          type="button"
          className="packet-guide-close"
          disabled={!!saving}
          aria-label="Close portrait picker"
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      {error && (
        <p className="packet-guide-error" role="alert">
          {error}
        </p>
      )}
      <PacketPortraitGrid
        guide={guide}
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

export function PacketInvitation({
  guide,
  label,
  busy,
  onStart,
  onDismiss,
  onChooseExisting
}: {
  guide: ResolvedPacketGuide;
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
    node.querySelector<HTMLButtonElement>(".packet-guide-primary")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  const invite = (
    <div className="packet-guide-invite" data-appearance={guide.appearance}>
      <div className="packet-guide-lineup" aria-hidden="true">
        {guide.lineup.map((book) => (
          <div key={book}>
            <StarPortrait guide={guide} book={book} />
          </div>
        ))}
      </div>
      <div className="packet-guide-credits">
        <small>{guide.subtitle}</small>
        <h2 id="packet-guide-invite-title">{guide.title}</h2>
        <p id="packet-guide-invite-copy">{guide.invitation}</p>
        <button type="button" disabled={busy} className="packet-guide-primary" onClick={onStart}>
          {label}
        </button>
        {onChooseExisting && (
          <button type="button" className="packet-guide-link" disabled={busy} onClick={onChooseExisting}>
            Choose an existing character
          </button>
        )}
      </div>
    </div>
  );
  if (!onDismiss) return invite;
  return (
    <dialog
      data-appearance={guide.appearance ?? "theme"}
      ref={dialog}
      className="packet-guide-dialog packet-guide-entry"
      aria-labelledby="packet-guide-invite-title"
      aria-describedby="packet-guide-invite-copy"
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
        className="packet-guide-close"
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
