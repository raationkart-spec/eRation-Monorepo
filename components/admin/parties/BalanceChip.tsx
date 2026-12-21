"use client";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import clsx from "clsx";
import { formatMoney } from "@/lib/format";

export default function BalanceChip({ balance }: { balance: number }) {
  if (balance === 0) return <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-500">Settled</span>;
  const receive = balance > 0;
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold tabular-nums",
      receive ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
      {receive ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
      {formatMoney(Math.abs(balance))} <span className="font-semibold opacity-75">{receive ? "to receive" : "to pay"}</span>
    </span>
  );
}
