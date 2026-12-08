"use client";

import { useEffect, useState } from "react";

import { concertFallback, concertPhoto } from "@/lib/event-image";

const LAST = "/event-placeholder.svg";

/** A cover image. If it fails, it falls back to a concert photo (`fallback`), then to the bundled placeholder. */
export function EventPoster({ src, alt, fallback }: { src: string; alt: string; fallback?: string }) {
  const second = fallback ?? concertPhoto(0);
  return (
    <img
      className="poster"
      src={src}
      alt={alt}
      decoding="async"
      onError={(event) => {
        const img = event.currentTarget;
        if (img.dataset.fell === "2") return;
        if (img.dataset.fell === "1" || img.src === second) {
          img.dataset.fell = "2";
          img.src = LAST;
          return;
        }
        img.dataset.fell = "1";
        img.src = second;
      }}
    />
  );
}

export function CoverField({
  eventId,
  artwork,
  onArtwork,
  onFile,
}: {
  eventId?: string;
  artwork: string;
  onArtwork: (value: string) => void;
  onFile: (file: File | null) => void;
}) {
  const [local, setLocal] = useState("");
  useEffect(() => () => {
    if (local) URL.revokeObjectURL(local);
  }, [local]);
  const src = local || (eventId && artwork.startsWith("image/") ? `/api/events/${eventId}/image` : concertFallback(eventId ?? "new"));
  return (
    <label>
      Cover image
      <EventPoster src={src} alt="Cover preview" />
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          onFile(file);
          setLocal((current) => {
            if (current) URL.revokeObjectURL(current);
            return file ? URL.createObjectURL(file) : "";
          });
        }}
      />
      {artwork.startsWith("image/") || local ? (
        <button
          type="button"
          onClick={() => {
            onArtwork("");
            onFile(null);
            setLocal((current) => {
              if (current) URL.revokeObjectURL(current);
              return "";
            });
          }}
        >
          Remove image
        </button>
      ) : null}
    </label>
  );
}
