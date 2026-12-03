import { redirect } from "next/navigation";
import { isAuthDisabled } from "@/lib/auth";
import OfficeLoginForm from "./OfficeLoginForm";

export const dynamic = "force-dynamic";

export default function OfficeLoginPage() {
  if (isAuthDisabled()) redirect("/office");
  return <OfficeLoginForm />;
}
