"use client";

import { useSession } from "next-auth/react";
import { Register } from "@/components/pos/Register";
import type { Staff } from "@/components/pos/register";
import "./pos.css";

export default function PosPage() {
  const { data } = useSession();
  const cashier = data?.user as Staff | undefined;
  if (!cashier?.id) return <main className="register register-loading">Connecting to the register…</main>;
  return <Register key={cashier.id} cashier={cashier}/>;
}
