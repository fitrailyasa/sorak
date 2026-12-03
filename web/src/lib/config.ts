import path from "path";

function readEnv(name: string): string {
  const value = process.env[name];
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001F]/g, "").trim();
}

export function sessionCookieName(): string {
  const name = readEnv("SESSION_COOKIE") || "app_session";
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) ? name : "app_session";
}

export function dataFile(): string {
  const dir = readEnv("DATA_DIR") || path.join(process.cwd(), "data");
  return path.join(dir, "sim.json");
}

export function allowSimulationReset(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return readEnv("SIM_ALLOW_RESET").toLowerCase() === "true";
}
