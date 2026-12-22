import { createHash, timingSafeEqual } from "node:crypto";

export const ACCESS_COOKIE = "access";
const MIN_LENGTH = 24;

const digest = (text: string) => createHash("sha256").update(`movie-alerts:${text}`).digest();

/** The server's key, or null when missing or too short to be safe. Null keeps the site locked. */
function accessKey() {
  const key = process.env.ACCESS_KEY?.trim();
  return key && key.length >= MIN_LENGTH ? key : null;
}

export const accessConfigured = () => accessKey() !== null;

export function isValidKey(candidate: string | null | undefined) {
  const key = accessKey();
  return Boolean(key && candidate && timingSafeEqual(digest(candidate.trim()), digest(key)));
}

/** The cookie holds a hash, so it never reveals the key; changing the key signs out every device. */
export function cookieValue() {
  const key = accessKey();
  return key && digest(`cookie:${key}`).toString("hex");
}

export function isValidCookie(value: string | undefined) {
  const expected = cookieValue();
  return Boolean(expected && value && timingSafeEqual(digest(value), digest(expected)));
}
