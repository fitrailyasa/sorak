import { api } from "@/lib/api-client";

export function eventImageSrc(id: string, hasImage: boolean) {
  return hasImage ? `/api/events/${id}/image` : "/event-placeholder.svg";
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
