import { afterEach, expect, it, vi } from "vitest";
import { cookieValue, isValidCookie, isValidKey } from "./access";

const KEY = "k".repeat(32);
afterEach(() => vi.unstubAllEnvs());

it("accepts only the right key and its cookie", () => {
  vi.stubEnv("ACCESS_KEY", KEY);
  expect(isValidKey(KEY)).toBe(true);
  expect(isValidKey("x".repeat(32))).toBe(false);
  expect(isValidKey(null)).toBe(false);
  expect(isValidCookie(cookieValue()!)).toBe(true);
  expect(isValidCookie(KEY)).toBe(false);
  expect(isValidCookie(undefined)).toBe(false);
});

it("stays locked when the key is missing or short, and old cookies die with the key", () => {
  vi.stubEnv("ACCESS_KEY", KEY);
  const old = cookieValue()!;
  for (const key of ["", "short", "n".repeat(32)]) {
    vi.stubEnv("ACCESS_KEY", key);
    expect(isValidCookie(old)).toBe(false);
  }
  vi.stubEnv("ACCESS_KEY", "");
  expect(isValidKey("")).toBe(false);
  expect(isValidCookie("")).toBe(false);
});
