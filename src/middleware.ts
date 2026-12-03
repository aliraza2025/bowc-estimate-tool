import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { DESK_SESSION_COOKIE, SESSION_COOKIE } from "@/lib/auth";

const PUBLIC = ["/login", "/office/login", "/desk", "/api/auth"];

function authDisabled(): boolean {
  const v = (process.env.AUTH_DISABLED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function isPublicAsset(pathname: string): boolean {
  return /\.(?:png|jpe?g|gif|svg|webp|ico)$/i.test(pathname);
}

function isDeskPath(pathname: string): boolean {
  return (
    pathname === "/office" ||
    (pathname.startsWith("/office/") && pathname !== "/office/login")
  );
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Trusted internal server: skip cookie gates entirely.
  if (authDisabled()) {
    return NextResponse.next();
  }

  if (PUBLIC.some((p) => pathname.startsWith(p)) || isPublicAsset(pathname)) {
    return NextResponse.next();
  }

  // Desk quote page uses its own cookie.
  if (isDeskPath(pathname)) {
    const desk = request.cookies.get(DESK_SESSION_COOKIE)?.value;
    if (desk !== "ok") {
      if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      const url = request.nextUrl.clone();
      url.pathname = "/office/login";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  // Usage + office log: desk can write; main session can read.
  if (pathname.startsWith("/api/usage") || pathname.startsWith("/api/office-log")) {
    const main = request.cookies.get(SESSION_COOKIE)?.value;
    const desk = request.cookies.get(DESK_SESSION_COOKIE)?.value;
    if (main === "ok" || desk === "ok") return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Desk users also need predict + property APIs while on /office.
  if (
    pathname.startsWith("/api/estimate/") ||
    pathname.startsWith("/api/property")
  ) {
    const main = request.cookies.get(SESSION_COOKIE)?.value;
    const desk = request.cookies.get(DESK_SESSION_COOKIE)?.value;
    if (main === "ok" || desk === "ok") return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = request.cookies.get(SESSION_COOKIE)?.value;
  if (session !== "ok") {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpe?g|gif|svg|webp|ico)$).*)"],
};
