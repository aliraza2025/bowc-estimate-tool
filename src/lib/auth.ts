import { cookies } from "next/headers";

/** Main estimator / corrections / history session */
export const SESSION_COOKIE = "bow_estimate_session";

/** Front-desk / office-admin quote page session */
export const DESK_SESSION_COOKIE = "bow_desk_session";

/**
 * Trusted internal LAN / air-gapped server: set AUTH_DISABLED=true
 * so no shared passwords are required. Do not enable on public internet.
 */
export function isAuthDisabled(): boolean {
  const v = (process.env.AUTH_DISABLED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export function getOfficePassword(): string {
  const password = process.env.OFFICE_PASSWORD?.trim();
  if (password) return password;
  if (isAuthDisabled()) return "";
  // Dev-only fallback so `npm run dev` works before .env is filled.
  if (process.env.NODE_ENV !== "production") return "changeme-office";
  throw new Error("OFFICE_PASSWORD is required when AUTH_DISABLED is not true");
}

/** Separate password for /office quote desk (manual entry UI). */
export function getDeskPassword(): string {
  const password = process.env.DESK_PASSWORD?.trim();
  if (password) return password;
  if (isAuthDisabled()) return "";
  if (process.env.NODE_ENV !== "production") return "changeme-desk";
  throw new Error("DESK_PASSWORD is required when AUTH_DISABLED is not true");
}

export async function isAuthenticated(): Promise<boolean> {
  if (isAuthDisabled()) return true;
  const store = await cookies();
  return store.get(SESSION_COOKIE)?.value === "ok";
}

export async function isDeskAuthenticated(): Promise<boolean> {
  if (isAuthDisabled()) return true;
  const store = await cookies();
  return store.get(DESK_SESSION_COOKIE)?.value === "ok";
}

export function checkPassword(password: string): boolean {
  if (isAuthDisabled()) return true;
  return password === getOfficePassword();
}

export function checkDeskPassword(password: string): boolean {
  if (isAuthDisabled()) return true;
  return password === getDeskPassword();
}
