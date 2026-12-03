import { NextResponse } from "next/server";
import {
  deskUsageSummary,
  readUsageState,
  recordUsageEvent,
} from "@/lib/usage-store";

export async function GET() {
  const state = await readUsageState();
  return NextResponse.json({
    desk: deskUsageSummary(state),
    main: {
      lastLoginAt: state.main.lastLoginAt,
      lastSeenAt: state.main.lastSeenAt,
      loginCount: state.main.loginCount,
    },
    recent: state.recent.slice(0, 40),
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const role = body.role === "main" ? "main" : "desk";
  const type = ["login", "logout", "heartbeat", "quote"].includes(body.type)
    ? body.type
    : "heartbeat";
  const state = await recordUsageEvent(role, type, body.detail ? String(body.detail) : undefined);
  return NextResponse.json({
    ok: true,
    desk: deskUsageSummary(state),
  });
}
