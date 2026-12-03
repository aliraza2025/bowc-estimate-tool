import AppShell from "@/components/AppShell";
import DeskUsageStatus from "@/components/DeskUsageStatus";
import { listOfficeLog } from "@/lib/office-log-store";

export const dynamic = "force-dynamic";

export default async function OfficeLogPage() {
  const entries = await listOfficeLog();

  return (
    <AppShell title="Office desk log" showLogout maxWidth="7xl">
      <DeskUsageStatus />

      <div className="bowc-card p-4 mb-4 text-sm">
        <p className="font-medium text-bowc-heading mb-1">Share desk link (other computers)</p>
        <p className="text-bowc-muted break-all">
          {process.env.NEXT_PUBLIC_APP_URL
            ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/desk`
            : "Set NEXT_PUBLIC_APP_URL in .env.local (public tunnel/domain), then use /desk"}
        </p>
        <p className="text-xs text-bowc-muted mt-2">
          Green = desk page open in the last 2 minutes. Numbers update as they quote. Keep your
          computer + tunnel running while others use the link.
        </p>
      </div>

      <p className="text-sm text-bowc-muted mb-4">
        Every quote from the office desk page is logged here. Use these entries to spot pricing gaps
        and improve accuracy.
      </p>

      {entries.length === 0 ? (
        <div className="bowc-card p-6 text-bowc-muted text-sm">No desk quotes logged yet.</div>
      ) : (
        <div className="bowc-card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-bowc-border text-left text-bowc-muted">
                <th className="p-3 font-medium">When</th>
                <th className="p-3 font-medium">Address</th>
                <th className="p-3 font-medium">Scope</th>
                <th className="p-3 font-medium">Lead</th>
                <th className="p-3 font-medium">Sqft</th>
                <th className="p-3 font-medium">Quoted</th>
                <th className="p-3 font-medium">Band</th>
                <th className="p-3 font-medium">Customer</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-b border-bowc-border/60 align-top">
                  <td className="p-3 whitespace-nowrap text-bowc-muted">
                    {new Date(e.createdAt).toLocaleString()}
                  </td>
                  <td className="p-3">{e.address || "—"}</td>
                  <td className="p-3">{e.scope}</td>
                  <td className="p-3">{e.leadSource}</td>
                  <td className="p-3">{e.sqft ?? "—"}</td>
                  <td className="p-3 font-semibold">${e.quotedPrice.toFixed(0)}</td>
                  <td className="p-3 text-bowc-muted">
                    {e.bandLow != null && e.bandHigh != null
                      ? `$${e.bandLow.toFixed(0)}–$${e.bandHigh.toFixed(0)}`
                      : "—"}
                  </td>
                  <td className="p-3">
                    {e.customerName || "—"}
                    {e.customerPhone ? (
                      <div className="text-xs text-bowc-muted">{e.customerPhone}</div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
