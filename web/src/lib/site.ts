import { emptySocial, socialFrom, type SocialLinks } from "@/lib/social";

export type PublicSite = { title: string; description: string; hasLogo: boolean; hasFavicon: boolean; logoVersion: number; faviconVersion: number; downloadUrl: string; social: SocialLinks };

const fallback: PublicSite = { title: "sorak", description: "Tickets for the audience, not for scalpers.", hasLogo: false, hasFavicon: false, logoVersion: 0, faviconVersion: 0, downloadUrl: "", social: emptySocial() };

export async function loadPublic(): Promise<PublicSite> {
  const api = process.env.API_URL || "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${api}/api/settings/public`, { cache: "no-store" });
    if (!response.ok) throw new Error("settings");
    const body = (await response.json()) as Partial<PublicSite>;
    return {
      title: body.title || fallback.title,
      description: body.description || fallback.description,
      hasLogo: Boolean(body.hasLogo),
      hasFavicon: Boolean(body.hasFavicon),
      logoVersion: Number(body.logoVersion) || 0,
      faviconVersion: Number(body.faviconVersion) || 0,
      downloadUrl: typeof body.downloadUrl === "string" ? body.downloadUrl : "",
      social: socialFrom(body.social),
    };
  } catch {
    return fallback;
  }
}
