import {
  BillingError,
  assertNonNegativeInteger,
  assertPositiveInteger,
} from "./errors";

export { BillingError, type BillingErrorCode } from "./errors";

export const DEFAULT_DENOMINATIONS_RUPEES = [
  2000, 500, 200, 100, 50, 20, 10, 5, 2, 1,
] as const;

export interface ComputeChangeInput {
  payable: number;
  tendered: number;
}

export interface ComputeChangeResult {
  payable: number;
  tendered: number;
  change: number;
}

export interface NoteCount {
  denom: number;
  count: number;
}

export interface SuggestChangeNotesResult {
  notes: NoteCount[];
  remainder: number;
}

export interface ApplyShortChangeInput {
  change: number;
  giveAmount: number;
  maxWriteOff: number;
}

/**
 * Computes change to return (in paise) for a cash payment.
 * Throws `INSUFFICIENT_TENDERED` if `tendered < payable`.
 */
export function computeChange(input: ComputeChangeInput): ComputeChangeResult {
  assertNonNegativeInteger(input.payable, "payable");
  assertNonNegativeInteger(input.tendered, "tendered");

  if (input.tendered < input.payable) {
    throw new BillingError(
      "INSUFFICIENT_TENDERED",
      `Tendered amount (${input.tendered}) is less than payable (${input.payable})`,
    );
  }

  return {
    payable: input.payable,
    tendered: input.tendered,
    change: input.tendered - input.payable,
  };
}

/**
 * Adds a tapped cash note/coin (in paise) to the current tendered amount.
 */
export function addTenderedNote(current: number, note: number): number {
  assertNonNegativeInteger(current, "current");
  assertPositiveInteger(note, "note", "INVALID_DENOMINATION");
  return current + note;
}

/**
 * Greedily suggests note/coin counts (denominations in rupees) to make
 * `changePaise`, respecting optional drawer `available` counts.
 */
export function suggestChangeNotes(
  changePaise: number,
  denominationsRupees: readonly number[] = DEFAULT_DENOMINATIONS_RUPEES,
  available?: Record<number, number>,
): SuggestChangeNotesResult {
  assertNonNegativeInteger(changePaise, "changePaise");

  const sortedDenoms = [...denominationsRupees].sort((a, b) => b - a);
  for (const denom of sortedDenoms) {
    assertPositiveInteger(denom, "denomination", "INVALID_DENOMINATION");
  }

  let remaining = changePaise;
  const notes: NoteCount[] = [];

  for (const denom of sortedDenoms) {
    if (remaining <= 0) break;

    const denomPaise = denom * 100;
    const needed = Math.floor(remaining / denomPaise);
    if (needed <= 0) continue;

    let count = needed;
    if (available !== undefined) {
      const availCount = available[denom] ?? 0;
      assertNonNegativeInteger(availCount, `available[${denom}]`);
      count = Math.min(needed, availCount);
    }

    if (count > 0) {
      notes.push({ denom, count });
      remaining -= count * denomPaise;
    }
  }

  return { notes, remainder: remaining };
}

/**
 * Computes the write-off (in paise) when giving less change than owed
 * (e.g., giving ₹150 instead of ₹153 -> write-off of ₹3).
 * Throws `WRITE_OFF_EXCEEDS_CAP` if `change - giveAmount > maxWriteOff`.
 */
export function applyShortChange(input: ApplyShortChangeInput): number {
  assertNonNegativeInteger(input.change, "change");
  assertNonNegativeInteger(input.giveAmount, "giveAmount");
  assertNonNegativeInteger(input.maxWriteOff, "maxWriteOff");

  if (input.giveAmount > input.change) {
    throw new BillingError(
      "NEGATIVE_AMOUNT",
      `giveAmount (${input.giveAmount}) cannot exceed change (${input.change})`,
    );
  }

  const writeOff = input.change - input.giveAmount;
  if (writeOff > input.maxWriteOff) {
    throw new BillingError(
      "WRITE_OFF_EXCEEDS_CAP",
      `Write-off (${writeOff}) exceeds maxWriteOff (${input.maxWriteOff})`,
    );
  }

  return writeOff;
}
