"use client";

import { useEffect, useState } from "react";

export function EventPoster({ src, alt }: { src: string; alt: string }) {
  return (
    <img
      className="poster"
      src={src}
      alt={alt}
      onError={(event) => {
        if (!event.currentTarget.src.endsWith("/event-placeholder.svg")) event.currentTarget.src = "/event-placeholder.svg";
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
  const src = local || (eventId && artwork.startsWith("image/") ? `/api/events/${eventId}/image` : "/event-placeholder.svg");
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
