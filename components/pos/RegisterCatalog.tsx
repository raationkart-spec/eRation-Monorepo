"use client";

import { Barcode, Search, PackageSearch } from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import type { Translate } from "@/app/admin/pos/strings";
import { money, qty } from "./register";
import type { PosProduct } from "./usePosCart";

export function RegisterCatalog({ products, categories, category, setCategory, search, setSearch, input, keyDown,
  selectProduct, t, loading, multiplier, activeIndex }: {
  products: PosProduct[]; categories: [string, string][]; category: string; setCategory: (value: string) => void;
  search: string; setSearch: (value: string) => void; input: RefObject<HTMLInputElement | null>;
  keyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  selectProduct: (product: PosProduct) => void; t: Translate; loading: boolean; multiplier: number; activeIndex: number;
}) {
  return <section className="register-catalog" aria-label={t("catalog")}>
    <label className="catalog-search">
      <Search size={23}/>
      <input ref={input} aria-label={t("search")} placeholder={t("search")} value={search} onChange={event => setSearch(event.target.value)}
        onKeyDown={keyDown} autoComplete="off" spellCheck={false}/>
      {multiplier > 1 && <span className="quantity-prefix">{multiplier} ×</span>}
      <Barcode size={24} className="scan-symbol"/><kbd>F2</kbd>
    </label>
    <div className="category-rail" aria-label="Categories">
      <button type="button" className={!category ? "chosen" : ""} onClick={() => setCategory("")}>{t("all")}</button>
      {categories.map(([slug, name]) => <button type="button" className={category === slug ? "chosen" : ""} key={slug} onClick={() => setCategory(slug)}>
        {name}
      </button>)}
    </div>
    <div className="catalog-heading"><h2>{t("catalog")}</h2><span>{loading ? "Syncing…" : `${products.length} ${t("items").toLowerCase()}`}</span></div>
    <div className="catalog-scroll">
      {!products.length && !loading && <div className="empty-cart"><div><PackageSearch size={30}/></div><p>No matching items</p></div>}
      <div className="catalog-grid">
        {products.map((product, index) => <button key={product.id} disabled={product.stockMilli <= 0}
          className={`product-tile ${search && index === activeIndex ? "product-selected" : ""}`}
          type="button" onClick={() => selectProduct(product)}>
          <span className="product-visual"><span className="product-emoji" aria-hidden>{product.emoji || "📦"}</span>
            <small className={product.stockMilli > 0 ? "" : "negative"}>{product.stockMilli > 0 ? `${qty(product.stockMilli)} in stock` : t("out")}</small>
          </span>
          <strong>{product.name}</strong>
          <span className="product-pricing"><b>{money(product.price)}</b>
            {product.mrp > product.price && <del>{money(product.mrp)}</del>}</span>
          <small>{product.isLoose ? `per ${product.uom.toLowerCase()}` : product.unit}</small>
        </button>)}
      </div>
    </div>
  </section>;
}
