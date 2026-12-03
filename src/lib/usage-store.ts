import fs from "node:fs/promises";
import path from "node:path";
import { dataFile } from "./data-dir";

export type UsageEvent = {
  at: string;
  role: "desk" | "main";
  type: "login" | "logout" | "heartbeat" | "quote";
  detail?: string;
};

export type UsageState = {
  desk: {
    lastLoginAt: string | null;
    lastSeenAt: string | null;
    lastLogoutAt: string | null;
    loginCount: number;
    quoteCount: number;
  };
  main: {
    lastLoginAt: string | null;
    lastSeenAt: string | null;
    loginCount: number;
  };
  recent: UsageEvent[];
};

function usageFile(): string {
  return dataFile("usage-activity.json");
}
const MAX_RECENT = 200;
/** Consider desk "active" if heartbeat within this window */
export const DESK_ACTIVE_MS = 2 * 60 * 1000;

function emptyState(): UsageState {
  return {
    desk: {
      lastLoginAt: null,
      lastSeenAt: null,
      lastLogoutAt: null,
      loginCount: 0,
      quoteCount: 0,
    },
    main: {
      lastLoginAt: null,
      lastSeenAt: null,
      loginCount: 0,
    },
    recent: [],
  };
}

export async function readUsageState(): Promise<UsageState> {
  try {
    const raw = await fs.readFile(usageFile(), "utf8");
    return { ...emptyState(), ...JSON.parse(raw) } as UsageState;
  } catch {
    return emptyState();
  }
}

async function writeUsageState(state: UsageState): Promise<void> {
  const file = usageFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(state, null, 2)}\n`);
}

export async function recordUsageEvent(
  role: "desk" | "main",
  type: UsageEvent["type"],
  detail?: string,
): Promise<UsageState> {
  const state = await readUsageState();
  const at = new Date().toISOString();
  const event: UsageEvent = { at, role, type, detail };
  state.recent = [event, ...state.recent].slice(0, MAX_RECENT);

  if (role === "desk") {
    if (type === "login") {
      state.desk.lastLoginAt = at;
      state.desk.lastSeenAt = at;
      state.desk.loginCount += 1;
    } else if (type === "logout") {
      state.desk.lastLogoutAt = at;
    } else if (type === "heartbeat") {
      state.desk.lastSeenAt = at;
    } else if (type === "quote") {
      state.desk.lastSeenAt = at;
      state.desk.quoteCount += 1;
    }
  } else {
    if (type === "login") {
      state.main.lastLoginAt = at;
      state.main.lastSeenAt = at;
      state.main.loginCount += 1;
    } else if (type === "heartbeat") {
      state.main.lastSeenAt = at;
    }
  }

  await writeUsageState(state);
  return state;
}

export function deskUsageSummary(state: UsageState, now = Date.now()) {
  const lastSeen = state.desk.lastSeenAt ? Date.parse(state.desk.lastSeenAt) : null;
  const active = lastSeen != null && now - lastSeen <= DESK_ACTIVE_MS;
  const quotesToday = state.recent.filter((e) => {
    if (e.role !== "desk" || e.type !== "quote") return false;
    const d = new Date(e.at);
    const t = new Date(now);
    return (
      d.getFullYear() === t.getFullYear() &&
      d.getMonth() === t.getMonth() &&
      d.getDate() === t.getDate()
    );
  }).length;
  const loginsToday = state.recent.filter((e) => {
    if (e.role !== "desk" || e.type !== "login") return false;
    const d = new Date(e.at);
    const t = new Date(now);
    return (
      d.getFullYear() === t.getFullYear() &&
      d.getMonth() === t.getMonth() &&
      d.getDate() === t.getDate()
    );
  }).length;

  return {
    active,
    lastSeenAt: state.desk.lastSeenAt,
    lastLoginAt: state.desk.lastLoginAt,
    lastLogoutAt: state.desk.lastLogoutAt,
    loginCount: state.desk.loginCount,
    quoteCount: state.desk.quoteCount,
    quotesToday,
    loginsToday,
    statusLabel: active ? "Desk in use now" : "Desk idle",
  };
}
