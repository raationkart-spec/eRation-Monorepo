/**
 * TypeScript re-export of the single-source Hinglish/Bengali grocery synonym
 * expander and fuzzy scorer (`desktop/src/offline/synonyms.js`).
 */

const synonymsCjs = require("../../desktop/src/offline/synonyms.js");

export interface SearchableProduct {
  name: string;
  brand?: string | null;
  tags?: readonly string[] | null;
  barcode?: string | null;
  itemCode?: string | null;
  slug?: string | null;
}

export const HINGLISH_SYNONYMS: ReadonlyMap<string, readonly string[]> =
  synonymsCjs.HINGLISH_SYNONYMS;

export const expandQuery: (q: string) => string[] = synonymsCjs.expandQuery;

export const damerauLevenshtein: (a: string, b: string) => number =
  synonymsCjs.damerauLevenshtein;

export const scoreMatch: (
  product: SearchableProduct,
  terms: readonly string[],
) => number = synonymsCjs.scoreMatch;
