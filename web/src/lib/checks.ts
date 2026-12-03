export function textLen(value: string, min: number, max: number): boolean {
  const length = value.trim().length;
  return length >= min && length <= max;
}

export function inRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function emailOk(value: string): boolean {
  const email = value.trim().toLowerCase();
  const at = email.indexOf("@");
  if (at < 1 || email.includes(" ") || email.length > 120) return false;
  const host = email.slice(at + 1);
  return host.length >= 3 && host.includes(".") && !host.startsWith(".") && !host.endsWith(".");
}

export function phoneOk(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function passwordOk(value: string): boolean {
  const text = value.trim();
  return text.length >= 8 && text.length <= 80 && ![...text].some((char) => char.charCodeAt(0) < 32);
}

export function roleKeyOk(value: string): boolean {
  return /^[a-z0-9-]{1,40}$/i.test(value.trim());
}

export function redirectOk(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (text.length > 300 || text.includes(" ")) return false;
  return text.startsWith("https://") || text.startsWith("http://");
}
