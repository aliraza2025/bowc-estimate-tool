import { NextResponse } from "next/server";
import {
  checkDeskPassword,
  checkPassword,
  DESK_SESSION_COOKIE,
  isAuthDisabled,
  SESSION_COOKIE,
} from "@/lib/auth";
import { recordUsageEvent } from "@/lib/usage-store";

const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 7,
  secure: process.env.NODE_ENV === "production" && !isAuthDisabled(),
};

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const password = String((body as { password?: string }).password ?? "");
  const role = String((body as { role?: string }).role ?? "office");

  if (role === "desk") {
    if (!checkDeskPassword(password)) {
      return NextResponse.json({ error: "Invalid password" }, { status: 401 });
    }
    await recordUsageEvent("desk", "login");
    const res = NextResponse.json({ ok: true, role: "desk", authDisabled: isAuthDisabled() });
    res.cookies.set(DESK_SESSION_COOKIE, "ok", sessionCookieOptions);
    return res;
  }

  if (!checkPassword(password)) {
    return NextResponse.json({ error: "Invalid password" }, { status: 401 });
  }
  await recordUsageEvent("main", "login");
  const res = NextResponse.json({ ok: true, role: "office", authDisabled: isAuthDisabled() });
  res.cookies.set(SESSION_COOKIE, "ok", sessionCookieOptions);
  return res;
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const role = url.searchParams.get("role") || "office";
  if (role === "desk") {
    await recordUsageEvent("desk", "logout");
  }
  const res = NextResponse.json({ ok: true });
  if (role === "desk") {
    res.cookies.set(DESK_SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  } else {
    res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  }
  return res;
}
