"use client";

import { useEffect, useState } from "react";
import type { usePrinter } from "@/lib/pos/usePrinter";
import { PosDialog, RegisterError, useSubmit } from "./PosDialog";

export function RegisterSettings({ printer, close, canRestart }: {
  printer: ReturnType<typeof usePrinter>; close: () => void; canRestart: boolean;
}) {
  const [weight, setWeight] = useState(() => localStorage.getItem("quickcart.pos.scale.weight") ?? "21");
  const [price, setPrice] = useState(() => localStorage.getItem("quickcart.pos.scale.price") ?? "22");
  const [failed, setFailed] = useState(0);
  const [version, setVersion] = useState("");
  const submit = useSubmit();
  const bridge = window.quickcartDesktop;

  useEffect(() => {
    void bridge?.getPrintQueueStatus?.().then(status => setFailed(status.failedCount)).catch(() => {});
    void bridge?.getUpdateStatus?.().then(status => {
      if (status.status === "downloaded") setVersion(status.version ?? "");
    }).catch(() => {});
  }, [bridge]);

  return <PosDialog title="Register settings" close={close}>
    <form className="register-stack" onSubmit={event => {
      event.preventDefault();
      if (weight === price) return;
      localStorage.setItem("quickcart.pos.scale.weight", weight);
      localStorage.setItem("quickcart.pos.scale.price", price);
      close();
    }}>
      <h3>Weighing scale labels</h3>
      <div className="form-columns">
        <label>Weight prefix<input required inputMode="numeric" pattern="[0-9]{2}" maxLength={2} value={weight} onChange={event => setWeight(event.target.value)}/></label>
        <label>Price prefix<input required inputMode="numeric" pattern="[0-9]{2}" maxLength={2} value={price} onChange={event => setPrice(event.target.value)}/></label>
      </div>
      {weight === price && <RegisterError message="Choose different two-digit prefixes."/>}
      <label>Receipt width<select value={printer.paperWidth} onChange={event => printer.setPaperWidth(event.target.value as "58mm" | "80mm")}>
        <option value="80mm">80 mm</option><option value="58mm">58 mm</option>
      </select></label>
      {printer.isElectron && <>
        <label>Receipt printer<select value={printer.selectedPrinter} onChange={event => printer.setSelectedPrinter(event.target.value)}>
          <option value="">System default</option>
          {printer.printers.map(device => <option key={device.name} value={device.name}>{device.name}</option>)}
        </select></label>
        <label>Label printer<select value={printer.labelPrinterName} onChange={event => printer.setLabelPrinterName(event.target.value)}>
          <option value="">System default</option>
          {printer.printers.map(device => <option key={device.name} value={device.name}>{device.name}</option>)}
        </select></label>
        <div className="register-choices">
          <button type="button" disabled={submit.busy} onClick={() => void submit.run(async () => {
            const result = await bridge?.testPrint(printer.selectedPrinter || undefined);
            if (!result?.success) throw new Error(result?.error || "Test print failed");
          })}>Test print</button>
          {failed > 0 && <button type="button" disabled={submit.busy} onClick={() => void submit.run(async () => {
            const result = await bridge?.retryFailedPrints?.();
            if (result) setFailed(result.remaining);
          })}>Retry failed prints ({failed})</button>}
          {version && <button type="button" disabled={submit.busy || !canRestart} onClick={() => void submit.run(async () => {
            const result = await bridge?.installUpdateNow?.();
            if (!result?.success) throw new Error(result?.error || "Update could not be installed");
          })}>Install v{version}</button>}
        </div>
      </>}
      <RegisterError message={submit.error}/>
      <button type="submit" className="primary" disabled={weight === price || submit.busy}>Save settings</button>
    </form>
  </PosDialog>;
}
