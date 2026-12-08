import { api } from "@/lib/api-client";

/**
 * Live-concert photography (Unsplash) used whenever an event has no uploaded cover,
 * and for the landing ribbon. Every one was checked by eye: stage lights, blue and neon
 * washes, festival crowds. Unsplash crops each to the exact shape asked for
 * (fit=crop, crop=entropy), so a cover never stretches.
 */
export const CONCERT_PHOTOS = [
  "1516450360452-9312f5e86fc7", // blue and pink stage, hands up
  "1499364615650-ec38552f4f34", // blue stage, band in haze
  "1563841930606-67e2bce48b78", // open-air stage under blue light
  "1598387993441-a364f854c3e1", // guitarist in blue beams
  "1514525253161-7a46d19cd819", // neon crowd, colour lasers
  "1585699324551-f6c309eedeca", // blue hall, full floor
  "1492684223066-81342ee5ff30", // confetti over a blue arena
  "1540039155733-5bb30b53aa14", // purple wash, hands in the air
  "1506157786151-b8491531f063", // festival main stage at night
  "1470229722913-7c0e2dbbafd3", // amber beams over the crowd
  "1459749411175-04bf5292ceea", // spotlit stage, crowd silhouettes
  "1533174072545-7a4b6ad7a6c3", // confetti drop, dark stage
  "1493225457124-a3eb161ffa5f", // singer in smoke and light
  "1468359601543-843bfaef291a", // arena from above
] as const;

export type CoverShape = "wide" | "poster" | "card" | "square";

const SIZE: Record<CoverShape, [number, number]> = {
  wide: [1600, 900],
  poster: [960, 1200],
  card: [1200, 800],
  square: [900, 900],
};

export function concertPhoto(index: number, shape: CoverShape = "wide") {
  const id = CONCERT_PHOTOS[((index % CONCERT_PHOTOS.length) + CONCERT_PHOTOS.length) % CONCERT_PHOTOS.length];
  const [w, h] = SIZE[shape];
  return `https://images.unsplash.com/photo-${id}?w=${w}&h=${h}&fit=crop&crop=entropy&q=80&auto=format`;
}

/** Stable photo index for an event id, so the same event keeps the same fallback photo everywhere. */
export function photoIndex(seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % CONCERT_PHOTOS.length;
}

export function concertFallback(seed: string, shape: CoverShape = "wide") {
  return concertPhoto(photoIndex(seed), shape);
}

/** The uploaded cover when there is one, otherwise this event's concert photo in the requested shape. */
export function eventImageSrc(id: string, hasImage: boolean, shape: CoverShape = "wide") {
  return hasImage ? `/api/events/${id}/image` : concertFallback(id, shape);
}

export async function uploadEventImage(path: string, file: File) {
  if (file.size > 1_500_000) {
    throw new Error("Use a JPEG, PNG, WEBP, or GIF under 1.5 MB.");
  }
  await api(path, {
    method: "POST",
    body: file,
    headers: { "content-type": file.type || "application/octet-stream" },
  });
}
