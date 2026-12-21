import { describe, it, expect } from "vitest";
import {
  HINGLISH_SYNONYMS,
  expandQuery,
  scoreMatch,
  damerauLevenshtein,
} from "@/lib/search/synonyms";

describe("Hinglish Search Synonyms & Ranking", () => {
  it("contains at least 150 curated synonym entries", () => {
    expect(HINGLISH_SYNONYMS.size).toBeGreaterThanOrEqual(150);
  });

  describe("expandQuery", () => {
    it("lowercases, strips diacritics, and expands Hinglish terms to English", () => {
      const terms = expandQuery("Āata");
      expect(terms).toContain("aata");
      expect(terms).toContain("atta");
      expect(terms).toContain("wheat flour");
    });

    it("collapses repeated letters (e.g. doooodh -> doodh -> milk)", () => {
      const terms = expandQuery("doooodh");
      expect(terms).toContain("doodh");
      expect(terms).toContain("milk");
    });

    it("supports bidirectional English -> Hinglish and Bengali-romanized terms", () => {
      expect(expandQuery("milk")).toContain("doodh");
      expect(expandQuery("sugar")).toContain("chini");
      expect(expandQuery("turmeric")).toContain("haldi");
      expect(expandQuery("dim")).toContain("egg");
      expect(expandQuery("doi")).toContain("curd");
      expect(expandQuery("peyaj")).toContain("onion");
      expect(expandQuery("holud")).toContain("turmeric");
      expect(expandQuery("biskut")).toContain("biscuit");
    });

    it("returns empty array for blank input", () => {
      expect(expandQuery("   ")).toEqual([]);
    });
  });

  describe("scoreMatch", () => {
    it("finds 'Aashirvaad Atta' when searching 'aata'", () => {
      const product = {
        id: "p1",
        name: "Aashirvaad Atta",
        brand: "Aashirvaad",
        tags: ["staples", "flour"],
      };
      const terms = expandQuery("aata");
      expect(scoreMatch(product, terms)).toBeGreaterThan(0);
    });

    it("finds 'Amul Milk' when searching 'doodh'", () => {
      const product = {
        id: "p2",
        name: "Amul Milk",
        brand: "Amul",
        tags: ["dairy"],
      };
      const terms = expandQuery("doodh");
      expect(scoreMatch(product, terms)).toBeGreaterThan(0);
    });

    it("ranks name prefix > word match > tag/brand match > fuzzy match", () => {
      const prefixProduct = { name: "Milk Powder", brand: "Nestle", tags: [] };
      const wordProduct = { name: "Amul Taaza Milk", brand: "Amul", tags: [] };
      const tagProduct = { name: "Amul Taaza", brand: "Amul", tags: ["milk"] };
      const fuzzyProduct = { name: "Fresh Mlik", brand: "Local", tags: [] };
      const unrelatedProduct = { name: "Detergent Bar", brand: "Surf", tags: ["laundry"] };

      const terms = ["milk"];
      const sPrefix = scoreMatch(prefixProduct, terms);
      const sWord = scoreMatch(wordProduct, terms);
      const sTag = scoreMatch(tagProduct, terms);
      const sFuzzy = scoreMatch(fuzzyProduct, terms);
      const sUnrelated = scoreMatch(unrelatedProduct, terms);

      expect(sPrefix).toBeGreaterThan(sWord);
      expect(sWord).toBeGreaterThan(sTag);
      expect(sTag).toBeGreaterThan(sFuzzy);
      expect(sFuzzy).toBeGreaterThan(0);
      expect(sUnrelated).toBe(0);
    });

    it("applies Damerau-Levenshtein <= 1 only for words >= 4 chars", () => {
      expect(damerauLevenshtein("milk", "mlik")).toBe(1);
      expect(scoreMatch({ name: "Amul Mlik" }, ["milk"])).toBeGreaterThan(0);
      // 3-char word should not fuzzy-match another 3-char word
      expect(scoreMatch({ name: "Red Dal" }, ["tea"])).toBe(0);
    });
  });
});
