"use client";
import { useState } from "react";
import { signOut } from "next-auth/react";
import { Trash2 } from "lucide-react";
import { useAuth } from "@/lib/store";

export function DeleteAccountButton() {
  const logout = useAuth((s) => s.logout);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/user/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not delete your account");
      }
      logout();
      await signOut({ redirect: false }).catch(() => undefined);
      window.location.href = "/";
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete your account");
      setBusy(false);
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-xs font-bold text-slate-400 transition hover:text-red-600"
      >
        <Trash2 size={14} /> Delete my account
      </button>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 id="delete-title" className="text-lg font-extrabold text-slate-900">
              Delete your account?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This permanently removes your profile, addresses and sign-in. Past orders are kept
              for accounting with your name and phone masked. This cannot be undone.
            </p>
            <label className="mt-4 block text-xs font-bold text-slate-500">
              Type <span className="text-red-600">DELETE</span> to confirm
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoFocus
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-red-500"
              />
            </label>
            {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => {
                  setOpen(false);
                  setText("");
                  setError(null);
                }}
                disabled={busy}
                className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={busy || text !== "DELETE"}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                {busy ? "Deleting…" : "Delete account"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
