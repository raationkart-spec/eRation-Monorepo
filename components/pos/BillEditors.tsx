"use client";

import { useEffect, useState } from "react";
import type { DiscountInput } from "@/lib/billing/totals";
import { PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { money, parseAmount, posApi, qty } from "./register";
import { lineRate, type CartLine, type Customer, type PosProduct } from "./usePosCart";

export function QuantityEditor({ product, initial, step, apply, close }: {
  product: PosProduct; initial?: number; step: number; apply: (value: number) => boolean | void; close: () => void;
}) {
  const [input, setInput] = useState(initial == null ? "" : String(initial / 1000));
  const [grams, setGrams] = useState(false);
  const looseKg = product.isLoose && product.uom === "KG";
  const milli = parseAmount(input, grams ? 0 : 3);
  const valid = milli !== null && milli > 0 && milli % step === 0;
  function save(value: number) { if (apply(value) !== false) close(); }
  return <PosDialog title="Quantity" close={close}>
    <form className="register-stack" onSubmit={event => { event.preventDefault(); if (valid) save(milli); }}>
      <h3>{product.name}</h3>
      <label>Quantity ({grams ? "g" : looseKg ? "kg" : product.isLoose ? product.uom.toLowerCase() : "pcs"})
        <input autoFocus data-pos-focus inputMode="decimal" value={input} onChange={event => setInput(event.target.value)}/>
      </label>
      {looseKg && <div className="register-choices">
        {[[250, "250 g"], [500, "500 g"], [1000, "1 kg"]].map(([value, label]) =>
          <button type="button" key={value} disabled={Number(value) % step !== 0} onClick={() => save(Number(value))}>{label}</button>)}
        <button type="button" onClick={() => { setGrams(!grams); setInput(milli === null ? "" : String(grams ? milli / 1000 : milli)); }}>{grams ? "Enter in kg" : "Enter in grams"}</button>
      </div>}
      {!valid && milli !== null && milli > 0 && <RegisterError message={`Use a multiple of ${qty(step)} ${looseKg ? "kg" : product.unit}`}/>}
      <button className="primary" type="submit" disabled={!valid}>Apply quantity <kbd>↵</kbd></button>
    </form>
  </PosDialog>;
}

export function DiscountEditor({ line, billDiscount, canDiscount, canOverride, apply, close }: {
  line?: CartLine; billDiscount?: DiscountInput; canDiscount: boolean; canOverride: boolean;
  apply: (scope: "line" | "bill" | "price", value?: DiscountInput, price?: number) => boolean; close: () => void;
}) {
  const [scope, setScope] = useState<"line" | "bill" | "price">(canDiscount ? (line ? "line" : "bill") : "price");
  const discount = scope === "bill" ? billDiscount : line?.lineDiscount;
  const [mode, setMode] = useState<"PCT" | "FLAT">(discount?.type ?? "PCT");
  const [amount, setAmount] = useState(discount ? String((discount.type === "PCT" ? discount.bps : discount.amount) / 100) : "");
  const price = line ? lineRate(line) : undefined;
  const parsed = parseAmount(amount);
  const valid = (scope !== "price" ? canDiscount : Boolean(price && (parsed ?? 0) <= price.mrp)) &&
    (amount === "" || (parsed !== null && (mode !== "PCT" || scope === "price" || parsed <= 10000)));
  function select(next: typeof scope) {
    const current = next === "bill" ? billDiscount : line?.lineDiscount;
    setScope(next);
    setMode(current?.type ?? "PCT");
    setAmount(next === "price" ? (line?.priceOverride !== undefined ? String(line.priceOverride / 100) : "") :
      current ? String((current.type === "PCT" ? current.bps : current.amount) / 100) : "");
  }
  return <PosDialog title="Discount & price" close={close}>
    <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      const value = parsed ? (mode === "PCT" ? { type: mode, bps: parsed } : { type: mode, amount: parsed }) : undefined;
      if (apply(scope, scope === "price" ? undefined : value, scope === "price" ? parsed ?? undefined : undefined)) close();
    }}>
      <div className="register-choices">
        <button type="button" className={scope === "line" ? "chosen" : ""} disabled={!line || !canDiscount} onClick={() => select("line")}>Line discount</button>
        <button type="button" className={scope === "bill" ? "chosen" : ""} disabled={!canDiscount} onClick={() => select("bill")}>Bill discount</button>
        <button type="button" className={scope === "price" ? "chosen" : ""} disabled={!line} onClick={() => select("price")}>Unit price</button>
      </div>
      {line && scope !== "bill" && <p>{line.product.name} · MRP {money(price!.mrp)}</p>}
      {scope === "price" && !canOverride && <p>A manager PIN is required at checkout.</p>}
      {scope !== "price" && <label>Discount type<select value={mode} onChange={event => { setMode(event.target.value as typeof mode); setAmount(""); }}>
        <option value="PCT">Percentage</option><option value="FLAT">Rupees</option>
      </select></label>}
      <label>{scope === "price" ? "New unit price (₹)" : mode === "PCT" ? "Discount (%)" : "Discount (₹)"}
        <input autoFocus data-pos-focus inputMode="decimal" placeholder={scope === "price" ? "Catalog price" : "0"} value={amount} onChange={event => setAmount(event.target.value)}/>
      </label>
      <button type="submit" className="primary" disabled={!valid}>Apply <kbd>↵</kbd></button>
    </form>
  </PosDialog>;
}

export function CustomerEditor({ attached, apply, close }: {
  attached?: Customer; apply: (customer?: Customer) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Customer[]>([]);
  const [searchError, setSearchError] = useState("");
  const [create, setCreate] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const submit = useSubmit();
  const select = (customer?: Customer) => { apply(customer); close(); };

  useEffect(() => {
    const controller = new AbortController();
    const delay = setTimeout(() => {
      if (!query.trim()) { setMatches([]); setSearchError(""); return; }
      posApi<{ parties: Customer[] }>("parties?q=" + encodeURIComponent(query.trim()), undefined, controller.signal)
        .then(data => { setMatches(data.parties); setSearchError(""); })
        .catch(error => { if (!controller.signal.aborted) setSearchError(error.message); });
    }, 150);
    return () => { clearTimeout(delay); controller.abort(); };
  }, [query]);

  return <PosDialog title="Customer" close={close}>
    {!create ? <div className="register-stack">
      <label>Search by phone or name<input autoFocus data-pos-focus value={query} onChange={event => { setMatches([]); setQuery(event.target.value); }}
        onKeyDown={event => { if (event.key === "Enter" && matches[0]) select(matches[0]); }}/></label>
      <RegisterError message={searchError}/>
      {matches.map(customer => <button key={customer.id} type="button" className="party-result" onClick={() => select(customer)}>
        <span><strong>{customer.name}</strong><small>{customer.phone ?? "—"}</small></span>
        <span>{money(customer.balance)} outstanding<small>{customer.tokens ?? 0} tokens</small></span>
      </button>)}
      <div className="register-choices">
        <button type="button" onClick={() => {
          if (/^\+?[\d -]+$/.test(query.trim())) setPhone(query.trim()); else setName(query.trim());
          setCreate(true);
        }}>Create customer</button>
        {attached && <button type="button" onClick={() => select(undefined)}>Remove {attached.name}</button>}
      </div>
    </div> : <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      void submit.run(async () => select((await posApi<{ party: Customer }>("parties", { name, phone: phone || null })).party));
    }}>
      <label>Name<input autoFocus data-pos-focus required value={name} maxLength={120} onChange={event => setName(event.target.value)}/></label>
      <label>Phone<input type="tel" value={phone} maxLength={20} onChange={event => setPhone(event.target.value)}/></label>
      <RegisterError message={submit.error}/>
      <button className="primary" type="submit" disabled={submit.busy}>Create and attach</button>
    </form>}
  </PosDialog>;
}
