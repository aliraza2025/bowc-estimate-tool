"use client";

export default function LogoutButton() {
  return (
    <button
      type="button"
      className="text-bowc-muted hover:text-bowc-slate text-sm"
      onClick={async () => {
        await fetch("/api/auth", { method: "DELETE" });
        window.location.href = "/login";
      }}
    >
      Logout
    </button>
  );
}
