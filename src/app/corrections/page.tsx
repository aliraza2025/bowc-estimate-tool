import AppShell from "@/components/AppShell";
import CorrectionLogSheet from "@/components/CorrectionLogSheet";
import { listEstimates, syncOfficeLogIntoEstimates } from "@/lib/estimates-store";

export const dynamic = "force-dynamic";

export default async function CorrectionsPage() {
  await syncOfficeLogIntoEstimates();
  const items = await listEstimates();
  // Newest first so paginated pages stay stable as desk quotes arrive.
  const sorted = [...items].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
  return (
    <AppShell title="Corrections" maxWidth="4xl" showLogout>
      <CorrectionLogSheet initialItems={sorted} />
    </AppShell>
  );
}
