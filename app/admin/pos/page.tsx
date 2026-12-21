"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Register } from "@/components/pos/Register";
import type { Staff } from "@/components/pos/register";
import "./pos.css";

export default function PosPage() {
  const { data, status } = useSession();
  const [offlineCashier, setOfflineCashier] = useState<Staff | null>(null);
  const [checkedOffline, setCheckedOffline] = useState(false);

  useEffect(() => {
    const offline = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
    if (!offline || data?.user) {
      setCheckedOffline(true);
      return;
    }
    let active = true;
    offline
      .getOfflineSession()
      .then((session) => {
        if (active && session?.cashier?.id) {
          setOfflineCashier(session.cashier as Staff);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckedOffline(true);
      });
    return () => {
      active = false;
    };
  }, [data?.user, status]);

  const cashier = (data?.user as Staff | undefined) ?? offlineCashier ?? undefined;
  if (!cashier?.id) {
    return (
      <main className="register register-loading">
        {checkedOffline ? "Connecting to the register…" : "Loading register…"}
      </main>
    );
  }
  return <Register key={cashier.id} cashier={cashier}/>;
}
