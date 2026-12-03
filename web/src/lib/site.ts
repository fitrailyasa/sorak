export async function loadPublic(): Promise<{ title: string; description: string }> {
  const api = process.env.API_URL || "http://127.0.0.1:8080";
  try {
    const response = await fetch(`${api}/api/settings/public`, { cache: "no-store" });
    if (!response.ok) throw new Error("settings");
    const body = (await response.json()) as { title?: string; description?: string };
    return {
      title: body.title || "sorak",
      description: body.description || "Tickets for the audience, not for scalpers.",
    };
  } catch {
    return { title: "sorak", description: "Tickets for the audience, not for scalpers." };
  }
}
