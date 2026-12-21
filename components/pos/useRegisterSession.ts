"use client";

import { useCallback, useEffect, useState } from "react";
import { defaults, posApi, type RegisterSettings, type Shift, type Terminal } from "./register";

type Current = RegisterSettings & { shift: Shift | null; shifts: Shift[] };

export function useRegisterSession(staffId: string) {
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [terminalId, setId] = useState("");
  const [loadedTerminal, setLoadedTerminal] = useState("");
  const [current, setCurrent] = useState<Current | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const terminal = terminals.find(item => item.id === terminalId);
  const setTerminal = useCallback((id: string) => {
    setLoadedTerminal(old => old === id ? old : "");
    setId(id);
    localStorage.setItem("quickcart.pos.terminal", id);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function start() {
      try {
        const [available, open, desktop] = await Promise.all([
          posApi<{ terminals: Terminal[] }>("terminals", undefined, controller.signal),
          posApi<Current>("shifts/current", undefined, controller.signal),
          window.quickcartDesktop?.getSettings?.().catch(() => undefined),
        ]);
        if (controller.signal.aborted) return;
        setTerminals(available.terminals);
        const persisted = desktop?.terminalId || localStorage.getItem("quickcart.pos.terminal");
        const chosen = available.terminals.find(item => item.id === persisted) ??
          open.shift?.terminal ?? (available.terminals.length === 1 ? available.terminals[0] : undefined);
        setTerminal(chosen?.id ?? "");
        if (!chosen) setCurrent(open);
      } catch (error) {
        if (!controller.signal.aborted) setError((error as Error).message);
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void start();
    return () => controller.abort();
  }, [staffId, setTerminal]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!terminalId) return;
    try {
      const data = await posApi<Current>("shifts/current?terminalId=" + encodeURIComponent(terminalId), undefined, signal);
      if (!signal?.aborted) { setCurrent(data); setError(""); setLoadedTerminal(terminalId); }
    } catch (error) { if (!signal?.aborted) setError((error as Error).message); }
  }, [terminalId]);

  useEffect(() => {
    const controller = new AbortController();
    const update = () => void refresh(controller.signal);
    update();
    const poll = setInterval(update, 30_000);
    window.addEventListener("focus", update);
    return () => { controller.abort(); clearInterval(poll); window.removeEventListener("focus", update); };
  }, [refresh]);

  const shift = current?.shift?.terminalId === terminalId && current.shift.cashierId === staffId ? current.shift : null;
  return {
    terminals, terminal, setTerminal, loading, terminalLoading: Boolean(terminalId && loadedTerminal !== terminalId && !error), error, refresh, shift, staff: current?.staff ?? [],
    permissions: current?.permissions ?? [], settings: { ...defaults, ...current?.config },
    setShift: (shift: Shift | null) => setCurrent(old => ({
      config: old?.config ?? null, staff: old?.staff ?? [], permissions: old?.permissions ?? [], shifts: shift ? [shift] : [], shift,
    })),
  };
}
