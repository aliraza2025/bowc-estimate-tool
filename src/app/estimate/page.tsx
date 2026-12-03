import EstimateWorkspace from "@/components/EstimateWorkspace";
import { isAuthDisabled } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default function EstimatePage() {
  return <EstimateWorkspace authDisabled={isAuthDisabled()} />;
}
