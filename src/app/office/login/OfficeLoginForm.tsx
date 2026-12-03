"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BrandLogo from "@/components/BrandLogo";

export default function OfficeLoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const configured = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
    setShareUrl(`${configured || window.location.origin}/desk`);
  }, []);

  async function copyShareLink() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, role: "desk" }),
    });
    if (!res.ok) {
      setError("Invalid desk password");
      return;
    }
    router.push("/office");
    router.refresh();
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-b from-bowc-tint to-bowc-page p-6">
      <form onSubmit={onSubmit} className="w-full max-w-md bowc-card p-8 shadow-bowc-lg">
        <div className="flex justify-center mb-4">
          <BrandLogo linkable={false} size="lg" />
        </div>
        <h1 className="text-center text-lg font-semibold text-bowc-heading mb-1">Office desk</h1>
        <p className="text-center text-sm text-bowc-muted mb-6">Manual address quotes only</p>

        {shareUrl && (
          <div className="mb-5 rounded-lg border border-bowc-border bg-bowc-tint/40 p-3">
            <p className="text-xs font-medium text-bowc-heading mb-1">Shareable desk login link</p>
            <p className="text-xs text-bowc-muted break-all mb-2">{shareUrl}</p>
            <button type="button" className="bowc-btn-primary w-full text-sm py-2" onClick={copyShareLink}>
              {copied ? "Copied!" : "Copy link to share"}
            </button>
          </div>
        )}

        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="bowc-input mb-4"
          placeholder="Desk password"
          autoFocus
        />
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <button type="submit" className="bowc-btn-primary w-full">
          Sign in to desk
        </button>
        <p className="text-center text-xs text-bowc-muted mt-4">
          Full estimate tool?{" "}
          <a href="/login" className="bowc-link">
            Main login
          </a>
        </p>
      </form>
    </main>
  );
}
