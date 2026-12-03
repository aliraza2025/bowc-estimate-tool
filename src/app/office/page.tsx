import OfficeDeskWorkspace from "@/components/OfficeDeskWorkspace";
import { isAuthDisabled } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default function OfficePage() {
  return <OfficeDeskWorkspace authDisabled={isAuthDisabled()} />;
}
