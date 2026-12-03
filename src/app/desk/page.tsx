import { redirect } from "next/navigation";
import { isAuthDisabled } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Short shareable desk link → desk workspace (or login when auth is enabled). */
export default function DeskShareLinkPage() {
  redirect(isAuthDisabled() ? "/office" : "/office/login");
}
