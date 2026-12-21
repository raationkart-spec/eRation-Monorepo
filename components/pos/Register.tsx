"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { signIn, signOut } from "next-auth/react";
import { ArrowLeft, LogOut, Printer, X } from "lucide-react";
import { hasPermission } from "@/lib/auth/permissions";
import { computeBill, type DiscountInput } from "@/lib/billing/totals";
import { useBarcodeScanner } from "@/lib/pos/useBarcodeScanner";
import { usePublishCustomerDisplay, buildUpiPayload } from "@/lib/pos/customerDisplay";
import { usePrinter } from "@/lib/pos/usePrinter";
import { POS_LIMITS } from "@/lib/pos/payload";
import { labels, shortcuts, type Language, type Translate } from "@/app/admin/pos/strings";
import { CashMovementsPanel } from "./CashMovementsPanel";
import { CustomerEditor, DiscountEditor, QuantityEditor } from "./BillEditors";
import { ReturnPanel, ReceiptPreview, RecentBills } from "./InvoicePanels";
import { OnlineOrdersQueueDrawer, type OnlineQueueOrder } from "./OnlineOrdersQueueDrawer";
import { OutboxPanel } from "./OutboxPanel";
import { PaymentModal, type Checkout } from "./PaymentModal";
import { PinFields, PosDialog, RegisterError, useSubmit } from "./PosDialog";
import { lineQuantity, lineStep, RegisterCart } from "./RegisterCart";
import { RegisterCatalog } from "./RegisterCatalog";
import { RegisterHeader, type HeaderAction } from "./RegisterHeader";
import { RegisterSettings } from "./RegisterSettings";
import { ShiftGate, ShiftPanel } from "./ShiftPanel";
import {
  buildCatalogIndex, money, posApi, searchCatalog, useCatalog, useRegisterStatus,
  type Approval, type RegisterReceipt, type Staff,
} from "./register";
import type { PosProduct } from "./usePosCart";
import { useRegisterSession } from "./useRegisterSession";
import { hasPendingCheckout, useReceiptPrinting, useRegisterCheckout } from "./useRegisterCheckout";
import { useRegisterScan } from "./useRegisterScan";
import { lineRate, usePosCart, type CartLine } from "./usePosCart";

type Panel = HeaderAction | "customer" | "discount" | "quantity" | "payment" | "receipt" | "return-slip" | "recall" | null;
type Queue = { orders: OnlineQueueOrder[]; pendingCount: number; canAcceptAndPrint: boolean };
const noCart: [] = [];
const emptyQueue = { orders: [], pendingCount: 0, canAcceptAndPrint: false };

export function Register({ cashier }: { cashier: Staff }) {
  const session = useRegisterSession(cashier.id);
  if (session.loading) return <main className="register register-loading">Loading terminals…</main>;
  return <Workstation key={session.terminal?.id ?? "unassigned"} cashier={cashier} session={session}/>;
}

function Workstation({ cashier, session }: { cashier: Staff; session: ReturnType<typeof useRegisterSession> }) {
  const { shift, terminal, settings } = session;
  const [cart, dispatch] = usePosCart(`${cashier.id}.${terminal?.id ?? "unassigned"}`);
  const [language, setLanguage] = useState<Language>(() => typeof window !== "undefined" && localStorage.getItem("quickcart.pos.language") === "hi" ? 1 : 0);
  const [panel, setPanel] = useState<Panel>(null);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [preview, setPreview] = useState<RegisterReceipt | null>(null);
  const [lastReceipt, setLastReceipt] = useState<RegisterReceipt | null>(null);
  const [done, setDone] = useState<RegisterReceipt | null>(null);
  const [upi, setUpi] = useState(0);
  const [queue, setQueue] = useState<Queue>(emptyQueue);
  const [retryTerminalMessage, setRetryTerminalMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const online = useRegisterStatus();
  const offlineBridge = typeof window !== "undefined" ? window.quickcartDesktop?.offline : undefined;
  const [offlineSync, setOfflineSync] = useState<{ pending: number; deadLetters: number; reauthRequired?: boolean } | null>(null);
  const [offlineSearchResults, setOfflineSearchResults] = useState<PosProduct[] | null>(null);
  const printer = usePrinter();
  const { active: bill, held } = cart;
  const checkout = useRegisterCheckout(bill, shift, { online, cashier, settings });
  const totals = useMemo(() => {
    try {
      return { bill: computeBill({ lines: bill.lines.map(line => ({ ...lineRate(line), qtyMilli: line.qtyMilli, lineDiscount: line.lineDiscount })),
        billDiscount: bill.discount, roundOffMode: settings.roundOffMode }), error: "" };
    } catch (error) { return { bill: null, error: (error as Error).message }; }
  }, [bill, settings.roundOffMode]);

  const translate: Translate = name => labels[name][language];
  const permission = (name: string) => hasPermission({ role: cashier.role, permissions: session.permissions }, name);
  const active = Boolean(shift && cart.loaded && !checkout.pending && permission("pos.sale"));
  const selected = bill.lines.find(line => line.id === selectedId) ?? bill.lines.at(-1);
  const catalog = useCatalog(terminal?.storeId);
  const index = useMemo(() => buildCatalogIndex(catalog.products), [catalog.products]);
  const categories = useMemo(() => [...new Map(catalog.products.filter(product => product.categorySlug)
    .map(product => [product.categorySlug, product.category?.name ?? product.categorySlug.replaceAll("-", " ")])).entries()], [catalog.products]);

  useEffect(() => {
    if (!offlineBridge) return;
    let activeFlag = true;
    const updateStatus = (s: { pending: number; deadLetters: number; reauthRequired?: boolean }) => {
      if (activeFlag) setOfflineSync({ pending: s.pending, deadLetters: s.deadLetters, reauthRequired: s.reauthRequired });
    };
    void offlineBridge.getSyncStatus().then(updateStatus).catch(() => {});
    const unsub = offlineBridge.onSyncEvent((evt) => {
      if (evt.status) updateStatus(evt.status);
      else void offlineBridge.getSyncStatus().then(updateStatus).catch(() => {});
    });
    return () => { activeFlag = false; unsub(); };
  }, [offlineBridge]);

  useEffect(() => {
    if (!offlineBridge || !query.trim()) {
      setOfflineSearchResults(null);
      return;
    }
    let cancelled = false;
    void offlineBridge.searchProducts(query.trim())
      .then((results) => {
        if (!cancelled && Array.isArray(results)) {
          setOfflineSearchResults(results as PosProduct[]);
        }
      })
      .catch(() => {
        if (!cancelled) setOfflineSearchResults(null);
      });
    return () => { cancelled = true; };
  }, [offlineBridge, query]);

  const displayed = useMemo(() => {
    if (offlineBridge && query.trim() && offlineSearchResults) {
      return offlineSearchResults
        .filter((p) => !category || p.categorySlug === category)
        .slice(0, 60);
    }
    return searchCatalog(catalog.products, index, query.trim(), category);
  }, [offlineBridge, offlineSearchResults, catalog.products, index, query, category]);

  const focus = useCallback(() => { requestAnimationFrame(() => input.current?.focus()); }, []);
  const notify = useCallback((text: string) => {
    clearTimeout(noticeTimer.current);
    setMessage(text);
    noticeTimer.current = setTimeout(() => setMessage(""), 5300);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const { print, drawer } = useReceiptPrinting(printer, notify);
  const scan = useRegisterScan({ codes: index.codes, lines: bill.lines, active, allowNegativeStock: Boolean(offlineBridge && online === false), notify, focus, add: line => {
    if (bill.lines.length >= POS_LIMITS.MAX_CART_LINES && !bill.lines.some(item => item.id === line.id)) {
      notify("Bill line limit reached."); return;
    }
    setSelectedId(line.id);
    setDone(null);
    setQuery("");
    setActiveIndex(0);
    dispatch({ type: "add", line });
    const id = CSS.escape(line.id);
    requestAnimationFrame(() => {
      const element = document.querySelector(`[data-line-id="${id}"]`);
      element?.scrollIntoView({ block: "nearest" });
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) element?.animate([{ backgroundColor: "#2e594e" }, { backgroundColor: "transparent" }], { duration: 460 });
    });
  } });

  const close = useCallback(() => { setPanel(null); focus(); }, [focus]);
  useEffect(() => { if (shift && !panel && !scan.prompt) focus(); }, [shift?.id, panel, scan.prompt, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshQueue = useCallback(() => {
    void posApi<Queue>("online-queue").then(setQueue).catch(() => {});
  }, []);
  useEffect(() => {
    if (!shift) return;
    refreshQueue();
    const timer = setInterval(refreshQueue, 20_000);
    return () => clearInterval(timer);
  }, [shift?.id, refreshQueue]); // eslint-disable-line react-hooks/exhaustive-deps

  const displayTotals = useMemo(() => ({
    lines: bill.lines.map((line, lineIndex) => ({
      key: line.id, name: line.product.name, qtyLabel: lineQuantity(line),
      rate: lineRate(line).unitPrice, amount: totals.bill?.lines[lineIndex]?.net ?? 0,
    })),
    itemCount: bill.lines.length, savings: totals.bill?.mrpSavings ?? 0, total: totals.bill?.payable ?? 0,
  }), [bill.lines, totals.bill]);

  usePublishCustomerDisplay(noCart, { isPaymentOpen: panel === "payment", isReceiptModalOpen: Boolean(done),
    activeReceipt: done, subtotal: totals.bill?.payable ?? 0, upiAmount: upi, totals: displayTotals,
    vpa: settings.upiVpa ?? undefined, billNo: bill.id.slice(0, 8) });

  function clearSearch() { setQuery(""); setActiveIndex(0); }
  function newLineQuantity(line: CartLine, next: number) {
    if (!active) return false;
    const product = catalog.products.find(product => product.id === line.product.id) ?? line.product;
    const others = bill.lines.filter(item => item.id !== line.id && item.product.id === product.id);
    if (next > 0 && (next % lineStep(line) || (!(offlineBridge && online === false) && (next + others.reduce((sum, item) => sum + item.qtyMilli, 0) > product.stockMilli ||
        line.batch && next + others.filter(item => item.batch?.id === line.batch?.id).reduce((sum, item) => sum + item.qtyMilli, 0) > line.batch.qtyMilli)))) {
      notify("Quantity exceeds stock or does not match the pack size.");
      return false;
    }
    dispatch({ type: "line", id: line.id, patch: { qtyMilli: Math.max(0, next) } });
    focus();
    return true;
  }
  function applyDiscount(scope: "line" | "bill" | "price", discount?: DiscountInput, price?: number) {
    const patch = scope === "price" ? { priceOverride: price } : { lineDiscount: discount };
    try {
      computeBill({ lines: bill.lines.map(line => {
        const updated = scope !== "bill" && line.id === selected?.id ? { ...line, ...patch } : line;
        return { ...lineRate(updated), qtyMilli: updated.qtyMilli, lineDiscount: updated.lineDiscount };
      }), billDiscount: scope === "bill" ? discount : bill.discount, roundOffMode: settings.roundOffMode });
    } catch (error) { notify((error as Error).message); return false; }
    if (scope === "bill") dispatch({ type: "discount", discount });
    else if (selected) dispatch({ type: "line", id: selected.id, patch });
    return true;
  }
  function hold() {
    dispatch({ type: "hold", nextId: crypto.randomUUID() });
    clearSearch(); scan.setPrefix(1); focus();
  }
  function recall(id: string) {
    dispatch({ type: "recall", id }); clearSearch(); scan.setPrefix(1); close();
  }
  function payment() {
    if (online === false && !offlineBridge) { notify("Reconnect to complete this sale."); return; }
    if ((active || checkout.pending) && totals.bill && bill.lines.length) setPanel("payment");
  }
  function outputError(error: unknown) { notify((error as Error).message); }

  function showReceipt(receipt: RegisterReceipt, isReturn = false) {
    setPreview(isReturn ? receipt : { ...receipt, barcode: receipt.orderNumber });
    setPanel(isReturn ? "return-slip" : "receipt");
  }
  async function confirm(tender: Checkout, approval?: Approval) {
    const result = await checkout.checkout(tender, approval);
    const raw = result.receipt;
    const receipt = {
      ...raw, barcode: raw.orderNumber,
      ...(settings.upiVpa && raw.dueAmount && raw.dueAmount > 0 ? {
        upiQrPayload: buildUpiPayload({ vpa: settings.upiVpa, storeName: raw.storeName, billNo: raw.orderNumber, amountPaise: raw.dueAmount }),
      } : {}),
    };
    setDone(receipt);
    setLastReceipt(receipt);
    setPreview(receipt);
    setPanel(null);
    clearSearch();
    dispatch({ type: "complete", nextId: crypto.randomUUID() });
    scan.clearBatches();
    catalog.refresh();
    void session.refresh();
    if (result.offlineSaved) notify("Saved offline · will sync");
    if (result.cash) void drawer().catch(outputError);
    void print(receipt).catch(outputError);
    focus();
  }
  function printLast() {
    if (lastReceipt) { showReceipt(lastReceipt); void print(lastReceipt).catch(outputError); return; }
    void posApi<{ orders: { id: string }[] }>("orders/recent?limit=1").then(async result => {
      if (!result.orders.length) { notify("No recent bills."); return; }
      const { receipt } = await posApi<{ receipt: RegisterReceipt }>(`orders/${result.orders[0].id}/receipt`);
      showReceipt(receipt);
      await print({ ...receipt, barcode: receipt.orderNumber });
    }).catch(outputError);
  }
  function action(value: HeaderAction) {
    if (value === "online") refreshQueue();
    if (value === "returns" && !permission("pos.return")) return;
    if (value === "returns" && online === false) { notify("Returns require an internet connection."); return; }
    if (value === "petty" && !permission("pos.petty_payout")) return;
    if (value === "switch" && online === false) { notify("Switching cashier requires an internet connection."); return; }
    if (value === "switch" && checkout.pending) { notify("Resolve the pending checkout before switching cashier."); return; }
    setPanel(value);
  }

  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!active || event.nativeEvent.isComposing) return;
    if (event.key === "*" && /^\d{1,4}$/.test(query)) {
      event.preventDefault(); scan.setPrefix(Math.max(1, Number(query))); clearSearch(); return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(current => Math.max(0, Math.min(displayed.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    const prefixed = /^(\d{1,4})\*(.*)$/.exec(text);
    if (prefixed) scan.setPrefix(Math.max(1, Number(prefixed[1])));
    const code = (prefixed ? prefixed[2] : text).trim();
    if (!code) { clearSearch(); return; }
    if (scan.scan(code)) { clearSearch(); return; }
    if (/^\d{4,}$/.test(code) || !displayed[activeIndex]) {
      notify(`${translate("unknown")} · ${labels.unknown[1 - language]}`);
      return;
    }
    void scan.choose({ product: displayed[activeIndex] });
  }
  useBarcodeScanner({ enabled: active && !panel && !scan.prompt, onScan: code => {
    if (!scan.scan(code)) notify(`${translate("unknown")} · ${labels.unknown[1 - language]}`);
  } });

  useEffect(() => {
    function keyboard(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.altKey) return;
      if (panel || scan.prompt) {
        if (event.key === "Escape" && panel === "online") { event.preventDefault(); close(); }
        return;
      }
      if (event.key === "?" && shift) { event.preventDefault(); setPanel("help"); return; }
      if (!shift) return;
      const use: Record<string, () => void> = {
        F2: focus, F3: () => { if (active) setPanel("customer"); },
        F4: () => { if (active && selected) setPanel("quantity"); },
        F5: () => { if (active && selected) setPanel("discount"); },
        F6: hold, F7: () => { if (held.length === 1) recall(held[0].id); else if (held.length) setPanel("recall"); },
        F8: () => action("returns"), F9: payment, F10: printLast, F11: () => action("petty"),
        Escape: () => { clearSearch(); scan.setPrefix(1); setDone(null); focus(); },
      };
      const callback = use[event.key];
      if (callback) { event.preventDefault(); callback(); }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  });

  const moves: ("PETTY_PAYOUT" | "CASH_IN" | "BANK_DEPOSIT" | "OWNER_WITHDRAWAL" | "EXPENSE")[] = [];
  if (permission("pos.petty_payout")) moves.push("PETTY_PAYOUT");
  if (permission("pos.shift")) moves.push("CASH_IN");
  if (permission("cashbook.expense")) moves.push("BANK_DEPOSIT", "OWNER_WITHDRAWAL", "EXPENSE");
  const approvalNeeded = bill.lines.some(line => line.priceOverride !== undefined) && !permission("pos.price_override");
  const visibleError = session.error || retryTerminalMessage || catalog.error;
  function switchLanguage() {
    const next = language === 0 ? 1 : 0;
    localStorage.setItem("quickcart.pos.language", next ? "hi" : "en");
    setLanguage(next);
  }
  async function display() {
    if (window.quickcartDesktop?.openCustomerDisplay) {
      const result = await window.quickcartDesktop.openCustomerDisplay();
      if (!result.success) throw new Error(result.error || "Customer display could not open");
    } else if (!window.open("/pos/display", "quickcart-customer-display", "popup,width=980,height=720")) {
      throw new Error("Allow pop-ups to open the customer display.");
    }
  }

  return <main className="register" lang={language ? "hi" : "en"}>
    <RegisterHeader t={translate} language={language} setLanguage={switchLanguage} terminal={terminal} cashier={cashier.name}
      shift={shift} online={online} held={held} pending={Number(Boolean(checkout.pending)) + held.filter(item => hasPendingCheckout(item.id)).length} active={bill} queue={queue.pendingCount}
      offlineSync={offlineSync}
      canReturn={permission("pos.return")} canPetty={permission("pos.petty_payout")} canMove={moves.length > 0}
      action={action} focusSearch={focus} recall={recall} hold={hold} display={() => void display().catch(outputError)}
      drawer={printer.isElectron ? () => void drawer().catch(outputError) : undefined}
      end={cashier.role === "CASHIER" ? <button type="button" aria-label="Sign out" onClick={() => void signOut({ redirectTo: "/admin/login" })}><LogOut size={18}/></button>
        : <Link href="/admin" aria-label="Back to admin"><ArrowLeft size={18}/></Link>}/>
    {visibleError && <div className="register-inline-error" role="alert">{visibleError}</div>}
    {shift ? <div className="register-workspace">
      <RegisterCatalog t={translate} products={displayed} categories={categories} category={category}
        setCategory={category => { setCategory(category); setActiveIndex(0); focus(); }} search={query}
        setSearch={value => { setQuery(value); setActiveIndex(0); }} input={input} keyDown={searchKey}
        selectProduct={product => { if (active) void scan.choose({ product }); }} loading={catalog.loading || scan.busy}
        multiplier={scan.multiplier} activeIndex={activeIndex}/>
      <RegisterCart t={translate} bill={bill} amounts={totals.bill} selected={selected?.id ?? ""} invalid={totals.error}
        pending={Boolean(checkout.pending)} online={online} allowOffline={Boolean(offlineBridge)} onSelect={setSelectedId} onQuantity={newLineQuantity}
        onEditQuantity={line => { setSelectedId(line.id); setPanel("quantity"); }}
        openCustomer={() => setPanel("customer")} openPay={payment} openDiscount={() => setPanel("discount")}/>
    </div> : <ShiftGate terminals={session.terminals} terminal={terminal} setTerminal={session.setTerminal} settings={settings}
      busy={session.loading || session.terminalLoading} online={online} onOpen={opened => { session.setShift(opened); void session.refresh(); }} hindi={!!language}/>}
    {(message || done && !panel) && <div className="register-toast" role="status">
      <span>{message || `Bill ${done?.orderNumber} saved`}</span>
      {!message && done && <button type="button" onClick={() => showReceipt(done)}><Printer size={16}/>Receipt preview</button>}
      <button type="button" aria-label="Dismiss message" onClick={() => { if (message) setMessage(""); else setDone(null); }}><X size={18}/></button>
    </div>}
    {panel === "help" && <PosDialog title={translate("shortcuts")} close={close}>
      <dl className="shortcut-list">{shortcuts.map(([key, label]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{translate(label)}</dd></div>)}
        <div><dt><kbd>3*</kbd></dt><dd>{language ? "अगला स्कैन तीन गुना" : "Scan the next item three times"}</dd></div>
        <div><dt><kbd>Enter</kbd></dt><dd>{language ? "चुनें या पक्का करें" : "Select item or confirm payment"}</dd></div>
        <div><dt><kbd>Esc</kbd></dt><dd>{language ? "वापस जाएँ" : "Go back"}</dd></div>
      </dl>
    </PosDialog>}
    {panel === "recall" && <PosDialog title="Recall held bill" close={close}><div className="register-stack">
      {held.map((item, index) => <button type="button" key={item.id} onClick={() => recall(item.id)}>{item.customer?.name ?? `Held ${index + 1}`} · {item.lines.length} items</button>)}
    </div></PosDialog>}
    {panel === "settings" && <RegisterSettings printer={printer} close={close} canRestart={!bill.lines.length && !checkout.pending}/>}
    {panel === "switch" && <CashierSwitch cashier={cashier} staff={session.staff} terminalId={terminal?.id} open={Boolean(shift)} close={close}
      onNeedShift={() => setPanel("shift")} onError={setRetryTerminalMessage}/>}
    {panel === "customer" && <CustomerEditor attached={bill.customer} apply={customer => dispatch({ type: "customer", customer })} close={close}/>}
    {panel === "discount" && <DiscountEditor line={selected} billDiscount={bill.discount} apply={applyDiscount} close={close}
      canDiscount={permission("pos.discount")} canOverride={permission("pos.price_override")}/>}
    {panel === "quantity" && selected && <QuantityEditor product={selected.product} initial={selected.qtyMilli} step={lineStep(selected)}
      apply={amount => newLineQuantity(selected, amount)} close={close}/>}
    {panel === "payment" && totals.bill && <PaymentModal billId={bill.id} total={totals.bill.payable} settings={settings} customer={bill.customer}
      canDiscount={permission("pos.discount")} canCredit={permission("pos.credit_sale")} staff={session.staff} approvalNeeded={approvalNeeded}
      locked={checkout.pending} onUpi={setUpi} close={close} confirm={confirm} hindi={!!language}/>}
    {(panel === "receipt" || panel === "return-slip") && preview && <ReceiptPreview paperWidth={printer.paperWidth} receipt={preview} close={close} print={print} isReturn={panel === "return-slip"}/>}
    {panel === "returns" && shift && <ReturnPanel shift={shift} close={close} onReturn={receipt => {
      showReceipt({ ...receipt, footerLines: ["RETURN SLIP"] }, true);
      catalog.refresh();
      void session.refresh();
      void print({ ...receipt, footerLines: ["RETURN SLIP"] }).catch(outputError);
    }}/>}
    {panel === "recent" && shift && <RecentBills shift={shift} close={close} allowVoid={permission("pos.void")} staff={session.staff}
      canApprove={session.staff.some(person => person.role !== "CASHIER")} show={showReceipt} refresh={() => void session.refresh()}/>}
    {(panel === "petty" || panel === "movements") && shift && <CashMovementsPanel initial={panel === "petty" ? "PETTY_PAYOUT" : "CASH_IN"}
      shift={shift} cashier={cashier} settings={settings} staff={session.staff} allowed={moves} online={online} print={print} close={close} refreshShift={() => void session.refresh()}/>}
    {panel === "shift" && shift && terminal && <ShiftPanel shift={shift} terminal={terminal} cashier={cashier.name} settings={settings}
      online={online} outboxCount={(offlineSync?.pending ?? 0) + (offlineSync?.deadLetters ?? 0)}
      print={print} close={close} onClosed={() => session.setShift(null)}/>}
    {panel === "outbox" && offlineBridge && <OutboxPanel close={close} onChanged={() => {
      void offlineBridge.getSyncStatus().then((s) => setOfflineSync({ pending: s.pending, deadLetters: s.deadLetters, reauthRequired: s.reauthRequired })).catch(() => {});
    }}/>}
    <OnlineOrdersQueueDrawer open={panel === "online"} onClose={close} orders={queue.orders} canAcceptAndPrint={queue.canAcceptAndPrint}
      onRefresh={refreshQueue} paperWidth={printer.paperWidth}/>
    {scan.prompt?.kind === "quantity" && <QuantityEditor product={scan.prompt.entry.product} step={scan.prompt.entry.product.qtyStepMilli}
      close={scan.close} apply={value => scan.prompt?.kind === "quantity" && scan.commit(scan.prompt.entry, scan.prompt.batch, value)}/>}
    {scan.prompt?.kind === "product" && <PosDialog title="Choose scanned item" close={scan.close}><div className="register-stack">
      {scan.prompt.entries.map(entry => <button type="button" key={entry.barcode?.id ?? entry.product.id} onClick={() => void scan.choose(entry)}>{entry.product.name} · {money(entry.product.price)}</button>)}
    </div></PosDialog>}
    {scan.prompt?.kind === "batch" && <PosDialog title="Choose MRP batch" close={scan.close}><div className="register-stack">
      {scan.prompt.batches.map(batch => <button type="button" key={batch.id} onClick={() => {
        if (scan.prompt?.kind === "batch") scan.chooseBatch(scan.prompt.entry, batch);
      }}>{batch.batchNo} · MRP {money(batch.mrp)} · {batch.qtyMilli / 1000} available</button>)}
    </div></PosDialog>}
  </main>;
}

function CashierSwitch({ cashier, staff, terminalId, open, close, onNeedShift, onError }: {
  cashier: Staff; staff: Staff[]; terminalId?: string; open: boolean; close: () => void;
  onNeedShift: () => void; onError: (message: string) => void;
}) {
  const [value, setValue] = useState<Approval>({ approverId: "", pin: "" });
  const submit = useSubmit();
  const available = staff.filter(person => person.role === "CASHIER" && person.id !== cashier.id);
  return <PosDialog title="Switch cashier" close={close}>
    <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      void submit.run(async () => {
        const result = await signIn("pos-switch", { redirect: false, userId: value.approverId, pin: value.pin, terminalId });
        if (!result?.ok || result.error) throw new Error("Cashier PIN was declined or the terminal has an open shift.");
        onError(""); close();
      });
    }}>
      {open ? <><p>Close this shift before handing over the terminal.</p><button type="button" className="primary" onClick={onNeedShift}>Go to shift</button></> :
        terminalId && available.length ? <>
          <PinFields staff={available} value={value} onChange={setValue}/>
          <button className="primary" type="submit" disabled={submit.busy}>Switch cashier</button>
        </> : <p>Select a terminal and make sure the next cashier has a PIN.</p>}
      <RegisterError message={submit.error}/>
    </form>
  </PosDialog>;
}
