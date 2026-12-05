export const socialKeys = ["instagram", "tiktok", "youtube", "github", "x", "facebook"] as const;

export type SocialKey = (typeof socialKeys)[number];

export type SocialLinks = Record<SocialKey, string>;

export const socialLabels: Record<SocialKey, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  github: "GitHub",
  x: "X",
  facebook: "Facebook",
};

export function emptySocial(): SocialLinks {
  return { instagram: "", tiktok: "", youtube: "", github: "", x: "", facebook: "" };
}

export function socialFrom(value: unknown): SocialLinks {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const links = emptySocial();
  for (const key of socialKeys) {
    links[key] = typeof source[key] === "string" ? source[key] : "";
  }
  return links;
}
