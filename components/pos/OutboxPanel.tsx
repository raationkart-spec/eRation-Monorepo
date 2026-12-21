"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { money } from "./register";

type OutboxEntry = {
  seq: number;
  id: string;
  idempotencyKey: string;
  kind: "SALE" | "CASH_MOVEMENT";
  payload: Record<string, unknown>;
  status: "PENDING" | "DEAD_LETTER" | "SENT";
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
};

export function OutboxPanel({ close, onChanged }: { close: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<OutboxEntry[]>([]);
  const submit = useSubmit();

  const load = useCallback(async () => {
    const offline = window.quickcartDesktop?.offline;
    if (!offline) return;
    setItems(await offline.listOutbox());
  }, []);

  useEffect(() => {
    void load();
    const unsub = window.quickcartDesktop?.offline?.onSyncEvent(() => {
      void load();
    });
    return () => unsub?.();
  }, [load]);

  const [reauth, setReauth] = useState(false);
  useEffect(() => {
    const offline = window.quickcartDesktop?.offline;
    void offline?.getSyncStatus?.().then((s) => setReauth(Boolean(s?.reauthRequired))).catch(() => {});
    return offline?.onSyncEvent((evt) => {
      if (evt.status) setReauth(Boolean(evt.status.reauthRequired));
    });
  }, []);

  const pendingCount = items.filter((i) => i.status === "PENDING").length;
  const deadCount = items.filter((i) => i.status === "DEAD_LETTER").length;

  return (
    <PosDialog title="Offline Sync Queue" close={() => { if (!submit.busy) close(); }}>
      <div className="register-stack">
        <div className="tender-total">
          <span>{pendingCount} pending · {deadCount} failed</span>
          <button
            type="button"
            disabled={submit.busy}
            onClick={() => void submit.run(async () => {
              await window.quickcartDesktop?.offline?.syncNow();
              await load();
              onChanged();
            })}
          >
            <RefreshCw size={16} /> Sync now
          </button>
        </div>
        {reauth && <RegisterError message="Re-login needed to sync. Sign in again; queued sales are safe and will upload afterwards." />}
        <RegisterError message={submit.error} />
        {items.length === 0 && <p>Outbox is empty.</p>}
        {items.map((item) => {
          const label = item.kind === "CASH_MOVEMENT"
            ? `${String(item.payload.type ?? "Cash movement")} · ${money(Number(item.payload.amount ?? 0))}`
            : `Bill ${String(item.payload.offlineInvoiceNumber ?? item.id.slice(0, 8))}`;
          return (
            <div key={item.id} className="movement-row">
              <div>
                <strong>{label}</strong>
                <small>
                  {item.status} · attempts: {item.attempts}
                  {item.lastError ? ` · ${item.lastError}` : ""}
                </small>
              </div>
              {item.status === "DEAD_LETTER" && (
                <>
                  <button
                    type="button"
                    disabled={submit.busy}
                    onClick={() => void submit.run(async () => {
                      await window.quickcartDesktop?.offline?.retryOutboxItem(item.id);
                      await load();
                      onChanged();
                    })}
                  >
                    <RotateCcw size={16} /> Retry
                  </button>
                  <button
                    type="button"
                    disabled={submit.busy}
                    onClick={() => void submit.run(async () => {
                      await window.quickcartDesktop?.offline?.discardOutboxItem(item.id);
                      await load();
                      onChanged();
                    })}
                  >
                    <Trash2 size={16} /> Discard
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </PosDialog>
  );
}
