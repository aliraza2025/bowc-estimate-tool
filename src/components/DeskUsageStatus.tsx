"use client";

import { useEffect, useState } from "react";

type DeskStatus = {
  active: boolean;
  statusLabel: string;
  lastSeenAt: string | null;
  lastLoginAt: string | null;
  quotesToday: number;
  loginsToday: number;
  quoteCount: number;
  loginCount: number;
};

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export default function DeskUsageStatus({ refreshMs = 15000 }: { refreshMs?: number }) {
  const [desk, setDesk] = useState<DeskStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/usage");
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setDesk(data.desk);
      } catch {
        /* ignore */
      }
    }
    load();
    const id = setInterval(load, refreshMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [refreshMs]);

  if (!desk) {
    return (
      <div className="bowc-card p-4 text-sm text-bowc-muted mb-4">Checking desk usage…</div>
    );
  }

  return (
    <div className="bowc-card p-4 mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span
          className={`inline-flex h-3 w-3 rounded-full ${desk.active ? "bg-emerald-500" : "bg-bowc-border"}`}
          title={desk.statusLabel}
        />
        <div>
          <div className="text-sm font-semibold text-bowc-heading">{desk.statusLabel}</div>
          <div className="text-xs text-bowc-muted">
            Last activity {timeAgo(desk.lastSeenAt)}
            {desk.lastLoginAt ? ` · Last login ${timeAgo(desk.lastLoginAt)}` : ""}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-xs text-bowc-muted">
        <div>
          <span className="font-medium text-bowc-heading">{desk.quotesToday}</span> quotes today
        </div>
        <div>
          <span className="font-medium text-bowc-heading">{desk.loginsToday}</span> logins today
        </div>
        <div>
          <span className="font-medium text-bowc-heading">{desk.quoteCount}</span> quotes total
        </div>
      </div>
    </div>
  );
}
