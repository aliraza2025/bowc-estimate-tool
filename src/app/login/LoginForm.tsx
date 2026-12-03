"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import BrandLogo from "@/components/BrandLogo";

export default function LoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (!res.ok) {
      setError("Invalid password");
      return;
    }
    router.push("/estimate");
    router.refresh();
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-b from-bowc-tint to-bowc-page p-6">
      <form onSubmit={onSubmit} className="w-full max-w-md bowc-card p-8 shadow-bowc-lg">
        <div className="flex justify-center mb-8">
          <BrandLogo linkable={false} size="lg" />
        </div>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="bowc-input mb-4"
          placeholder="Password"
          autoFocus
        />
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <button type="submit" className="bowc-btn-primary w-full">
          Sign in
        </button>
        <p className="text-center text-xs text-bowc-muted mt-4">
          Front desk quotes?{" "}
          <a href="/desk" className="bowc-link">
            Office desk login
          </a>
        </p>
      </form>
    </main>
  );
}
