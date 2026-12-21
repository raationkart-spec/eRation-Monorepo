"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Approval, Staff, SurfaceProps } from "./register";

export function PosDialog({ close, title, children }: SurfaceProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-pos-focus]")?.focus();
    return () => dialog?.close();
  }, []);

  return <dialog ref={ref} className="register-dialog" aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="dialog-heading">
      <h2>{title}</h2>
      <button type="button" aria-label="Close" onClick={close}><X size={20}/></button>
    </header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}

export function PinFields({ staff, value, onChange, managers = false }: {
  staff: Staff[]; value: Approval; onChange: (approval: Approval) => void; managers?: boolean;
}) {
  const options = managers ? staff.filter(person => person.role !== "CASHIER") : staff;
  return <fieldset className="register-fields">
    <legend>{managers ? "Manager approval" : "Cashier PIN"}</legend>
    <label>{managers ? "Manager" : "Cashier"}
      <select value={value.approverId} onChange={event => onChange({ approverId: event.target.value, pin: "" })} required>
        <option value="">Select staff member</option>
        {options.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </label>
    <label>PIN<input type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4,6}"
      maxLength={6} value={value.pin} onChange={event => onChange({ ...value, pin: event.target.value })} required/></label>
  </fieldset>;
}

export function RegisterError({ message }: { message: string }) {
  return message ? <p className="register-error" role="alert">{message}</p> : null;
}

export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await action(); } catch (error) { setError((error as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return { busy, error, run };
}
