import Link from "next/link";
import { isAuthDisabled } from "@/lib/auth";
import BrandLogo from "./BrandLogo";
import LogoutButton from "./LogoutButton";

type AppShellProps = {
  title?: string;
  children: React.ReactNode;
  maxWidth?: "4xl" | "6xl" | "7xl";
  showLogout?: boolean;
};

const widths = {
  "4xl": "max-w-4xl",
  "6xl": "max-w-6xl",
  "7xl": "max-w-7xl",
};

export default function AppShell({
  title,
  children,
  maxWidth = "6xl",
  showLogout = false,
}: AppShellProps) {
  const canLogout = showLogout && !isAuthDisabled();
  return (
    <div className={`min-h-screen bg-bowc-page ${widths[maxWidth]} mx-auto`}>
      <header className="bg-bowc-surface border-b border-bowc-border shadow-bowc sticky top-0 z-40">
        <div className={`${widths[maxWidth]} mx-auto px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-4`}>
          <BrandLogo size="sm" />
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/estimate" className="bowc-link">
              Estimate
            </Link>
            <Link href="/corrections" className="bowc-link">
              Corrections
            </Link>
            <Link href="/office-log" className="bowc-link">
              Office log
            </Link>
            <Link href="/history" className="bowc-link">
              History
            </Link>
            {canLogout && <LogoutButton />}
          </nav>
        </div>
      </header>

      <main className="px-4 md:px-6 py-6">
        {title && <h1 className="bowc-page-title mb-6">{title}</h1>}
        {children}
      </main>
    </div>
  );
}
