import AppShell from "@/components/AppShell";
import HistoryList from "@/components/HistoryList";
import { listEstimates, syncOfficeLogIntoEstimates } from "@/lib/estimates-store";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  await syncOfficeLogIntoEstimates();
  const items = await listEstimates();
  return (
    <AppShell title="History" maxWidth="4xl" showLogout>
      <HistoryList items={items} />
    </AppShell>
  );
}
