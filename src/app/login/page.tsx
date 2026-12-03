import { redirect } from "next/navigation";
import { isAuthDisabled } from "@/lib/auth";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  if (isAuthDisabled()) redirect("/estimate");
  return <LoginForm />;
}
