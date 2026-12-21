"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ListChecks,
  Plus,
  Trash2,
  ShoppingCart,
  Pencil,
  Check,
  X,
  Star,
  Minus,
  Search,
  AlertCircle,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/misc";
import { ProductImage } from "@/components/ProductImage";
import { ToastHost, useToast } from "@/components/toast";
import { Skel } from "@/components/skeletons";
import { useAuth, useCart, useCatalog } from "@/lib/store";
import { useHydrated } from "@/lib/useHydrated";
import { formatLooseQty, formatMoney } from "@/lib/format";
import { MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import type { Product } from "@/lib/types";

interface SavedListItem {
  id: string;
  productId: string;
  qtyMilli: number;
  product: Product | null;
}

interface SavedList {
  id: string;
  name: string;
  isDefault: boolean;
  items: SavedListItem[];
  updatedAt: string;
}

export default function MyListsPage() {
  const hydrated = useHydrated();
  const router = useRouter();
  const user = useAuth((s) => s.user);
  const setQty = useCart((s) => s.setQty);
  const mergeProducts = useCatalog((s) => s.mergeProducts);
  const show = useToast((s) => s.show);

  const [lists, setLists] = useState<SavedList[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  const [addingToListId, setAddingToListId] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);

  const [busyListId, setBusyListId] = useState<string | null>(null);
  const [skippedReport, setSkippedReport] = useState<{
    listName: string;
    skipped: { productId: string; name: string; reason: string }[];
  } | null>(null);

  const loadLists = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/user/lists");
      if (res.ok) {
        const data = await res.json();
        setLists(Array.isArray(data.lists) ? data.lists : []);
      }
    } catch {
      show("Could not load saved lists");
    } finally {
      setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    if (hydrated && user) {
      loadLists();
    } else if (hydrated) {
      setLoading(false);
    }
  }, [hydrated, user, loadLists]);

  useEffect(() => {
    if (!addingToListId || !searchQ.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/products?q=${encodeURIComponent(searchQ.trim())}&limit=8`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(Array.isArray(data.products) ? data.products : []);
        }
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [addingToListId, searchQ]);

  if (!hydrated || loading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Skel className="h-8 w-44" />
        <Skel className="h-28 w-full rounded-2xl" />
        <Skel className="h-44 w-full rounded-2xl" />
      </div>
    );
  }

  if (!user) {
    return (
      <EmptyState
        emoji="📝"
        title="Sign in to view your Kirana Lists"
        subtitle="Save monthly staples and reorder in one tap"
        ctaLabel="Sign in"
        ctaHref="/login?returnTo=/account/lists"
      />
    );
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/user/lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create list");
      setLists((prev) => [data.list, ...prev]);
      setNewName("");
      show("List created");
    } catch (err: any) {
      show(err.message || "Could not create list");
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (listId: string) => {
    const clean = editName.trim();
    if (!clean) return;
    const res = await fetch(`/api/user/lists/${listId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: clean }),
    });
    if (res.ok) {
      const data = await res.json();
      setLists((prev) => prev.map((l) => (l.id === listId ? data.list : l)));
      setEditingId(null);
      show("List renamed");
    } else {
      show("Could not rename list");
    }
  };

  const handleSetDefault = async (listId: string) => {
    const res = await fetch(`/api/user/lists/${listId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isDefault: true }),
    });
    if (res.ok) {
      setLists((prev) => prev.map((l) => ({ ...l, isDefault: l.id === listId })));
      show("Set as default monthly list");
    }
  };

  const handleDelete = async (listId: string) => {
    const res = await fetch(`/api/user/lists/${listId}`, { method: "DELETE" });
    if (res.ok) {
      setLists((prev) => prev.filter((l) => l.id !== listId));
      show("List deleted");
    } else {
      show("Could not delete list");
    }
  };

  const handleUpsertItem = async (listId: string, productId: string, qtyMilli: number) => {
    if (qtyMilli <= 0) {
      const res = await fetch(
        `/api/user/lists/${listId}/items?productId=${encodeURIComponent(productId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        setLists((prev) =>
          prev.map((l) =>
            l.id === listId
              ? { ...l, items: l.items.filter((i) => i.productId !== productId) }
              : l
          )
        );
      }
      return;
    }

    const res = await fetch(`/api/user/lists/${listId}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId, qtyMilli }),
    });
    if (res.ok) {
      const data = await res.json();
      setLists((prev) =>
        prev.map((l) => {
          if (l.id !== listId) return l;
          const exists = l.items.some((i) => i.productId === productId);
          return {
            ...l,
            items: exists
              ? l.items.map((i) => (i.productId === productId ? data.item : i))
              : [...l.items, data.item],
          };
        })
      );
    }
  };

  const handleAddListToCart = async (list: SavedList) => {
    setBusyListId(list.id);
    setSkippedReport(null);
    try {
      const res = await fetch(`/api/user/lists/${list.id}/to-cart`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add list to cart");

      const added: Array<{ product: Product; qtyMilli: number; quantity: number }> = data.added ?? [];
      const skipped: Array<{ productId: string; name: string; reason: string }> = data.skipped ?? [];

      if (added.length > 0) {
        mergeProducts(added.map((a) => a.product));
      }
      for (const entry of added) {
        setQty(entry.product.id, entry.quantity, undefined, entry.qtyMilli);
      }

      if (skipped.length > 0) {
        setSkippedReport({ listName: list.name, skipped });
      }

      if (added.length === 0) {
        show("No items in this list are currently in stock");
        return;
      }

      show(
        skipped.length > 0
          ? `Added ${added.length} item(s) to cart (${skipped.length} out of stock)`
          : `Added all ${added.length} item(s) to cart`
      );
      if (skipped.length === 0) {
        router.push("/cart");
      }
    } catch (err: any) {
      show(err.message || "Could not add list to cart");
    } finally {
      setBusyListId(null);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-12">
      <PageHeader title="My Kirana Lists" fallbackHref="/account" />

      {skippedReport && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1.5">
          <div className="flex items-center justify-between font-bold">
            <span className="flex items-center gap-1.5">
              <AlertCircle size={15} className="text-amber-700" />
              Skipped out-of-stock items from &ldquo;{skippedReport.listName}&rdquo;:
            </span>
            <Link href="/cart" className="text-orange-700 underline font-extrabold">
              Go to Cart →
            </Link>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-amber-800">
            {skippedReport.skipped.map((s) => (
              <li key={s.productId}>
                {s.name} ({s.reason === "OUT_OF_STOCK" ? "Out of stock" : "Unavailable"})
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Create new list */}
      <form
        onSubmit={handleCreate}
        className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"
      >
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New list name (e.g. Monthly Kirana)..."
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-orange-500"
        />
        <button
          type="submit"
          disabled={!newName.trim() || creating}
          className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-orange-700 disabled:opacity-50"
        >
          <Plus size={14} /> Create
        </button>
      </form>

      {lists.length === 0 ? (
        <EmptyState
          emoji="📋"
          title="No saved lists yet"
          subtitle="Create a monthly kirana list above, or save your cart / past order."
          ctaLabel="Browse Groceries"
          ctaHref="/"
        />
      ) : (
        <div className="space-y-4">
          {lists.map((list) => (
            <section
              key={list.id}
              className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                {editingId === list.id ? (
                  <div className="flex flex-1 items-center gap-2">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-bold outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleRename(list.id)}
                      className="rounded-lg bg-emerald-600 p-1.5 text-white"
                      aria-label="Save list name"
                    >
                      <Check size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg bg-slate-100 p-1.5 text-slate-600"
                      aria-label="Cancel rename"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <ListChecks size={18} className="text-orange-600 shrink-0" />
                    <h2 className="truncate text-base font-extrabold text-slate-900">
                      {list.name}
                    </h2>
                    {list.isDefault && (
                      <span className="rounded-full bg-orange-50 border border-orange-200 px-2 py-0.5 text-[10px] font-extrabold text-orange-700">
                        DEFAULT
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1.5 shrink-0">
                  {!list.isDefault && (
                    <button
                      type="button"
                      onClick={() => handleSetDefault(list.id)}
                      title="Set as default"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-amber-600"
                    >
                      <Star size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(list.id);
                      setEditName(list.name);
                    }}
                    title="Rename list"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(list.id)}
                    title="Delete list"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {list.items.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No items in this list yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {list.items.map((item) => {
                    const p = item.product;
                    if (!p) return null;
                    const stepMilli = p.isLoose ? p.qtyStepMilli || 250 : MILLI_PER_UNIT;
                    const outOfStock = !p.isActive || (p.stockMilli ?? 0) < stepMilli;
                    return (
                      <div key={item.id} className="flex items-center gap-3 py-2.5">
                        <ProductImage
                          imageUrl={p.imageUrl}
                          emoji={p.emoji}
                          alt={p.name}
                          className="h-11 w-11 rounded-lg border border-slate-100 shrink-0"
                          size="text-xl"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-slate-900">{p.name}</p>
                          <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            {formatMoney(p.price)} •{" "}
                            {p.isLoose
                              ? formatLooseQty(item.qtyMilli, p.uom)
                              : `${Math.round(item.qtyMilli / MILLI_PER_UNIT)} × ${p.unit}`}
                          </p>
                          {outOfStock && (
                            <span className="text-[10px] font-extrabold text-red-600">
                              Currently out of stock
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1 py-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpsertItem(list.id, p.id, item.qtyMilli - stepMilli)
                            }
                            className="p-1 text-slate-600 hover:text-red-600"
                            aria-label={`Decrease ${p.name}`}
                          >
                            {item.qtyMilli <= stepMilli ? <Trash2 size={12} /> : <Minus size={12} />}
                          </button>
                          <span className="min-w-[24px] text-center text-[11px] font-extrabold tabular-nums">
                            {p.isLoose
                              ? formatLooseQty(item.qtyMilli, p.uom)
                              : Math.round(item.qtyMilli / MILLI_PER_UNIT)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleUpsertItem(list.id, p.id, item.qtyMilli + stepMilli)
                            }
                            className="p-1 text-slate-600 hover:text-orange-600"
                            aria-label={`Increase ${p.name}`}
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add item inline search */}
              {addingToListId === list.id ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                  <div className="flex items-center gap-2">
                    <Search size={14} className="text-slate-400" />
                    <input
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                      placeholder="Search product to add..."
                      className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setAddingToListId(null);
                        setSearchQ("");
                      }}
                      className="text-xs font-bold text-slate-500"
                    >
                      Done
                    </button>
                  </div>
                  {searching && <p className="text-[11px] text-slate-400">Searching...</p>}
                  {searchResults.length > 0 && (
                    <div className="max-h-44 overflow-y-auto divide-y divide-slate-200/70 rounded-lg bg-white border border-slate-200">
                      {searchResults.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const step = p.isLoose ? p.qtyStepMilli || 250 : MILLI_PER_UNIT;
                            handleUpsertItem(list.id, p.id, step);
                            show(`Added ${p.name} to ${list.name}`);
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-orange-50"
                        >
                          <span className="truncate font-semibold text-slate-800">
                            {p.name} ({p.unit})
                          </span>
                          <span className="font-extrabold text-orange-600 shrink-0 ml-2">
                            + Add
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setAddingToListId(addingToListId === list.id ? null : list.id);
                    setSearchQ("");
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Plus size={14} /> Add Item
                </button>

                <button
                  type="button"
                  disabled={list.items.length === 0 || busyListId === list.id}
                  onClick={() => handleAddListToCart(list)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-orange-700 disabled:opacity-50"
                >
                  <ShoppingCart size={14} />
                  {busyListId === list.id ? "Checking stock..." : "Add All to Cart"}
                </button>
              </div>
            </section>
          ))}
        </div>
      )}

      <ToastHost />
    </div>
  );
}
