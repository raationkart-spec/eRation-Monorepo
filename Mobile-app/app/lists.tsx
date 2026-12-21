import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
  StatusBar,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft, ListChecks, Plus, Trash2, ShoppingCart, Pencil, Check, X } from "lucide-react-native";
import { useAuthStore } from "../store/useAuthStore";
import { useCartStore } from "../store/useCartStore";
import { api } from "../lib/api";
import { formatMoney } from "../lib/format";
import { SEMART_COLORS, RADII, SPACING, SHADOWS } from "../lib/theme";
import { Toast } from "../components/Toast";
import type { SavedList } from "../lib/types";

export default function ListsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topPadding = Math.max(insets.top, Platform.OS === "android" ? StatusBar.currentHeight || 28 : 12);

  const authToken = useAuthStore((s) => s.authToken);
  const setQty = useCartStore((s) => s.setQty);

  const [lists, setLists] = useState<SavedList[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const data = await api.getLists(authToken);
    setLists(data);
    setLoading(false);
  }, [authToken]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean || creating) return;
    setCreating(true);
    const res = await api.createList({ name: clean }, authToken);
    setCreating(false);
    if (res.success && res.list) {
      setLists((prev) => [res.list!, ...prev]);
      setNewName("");
      setToast("List created");
    } else {
      setToast(res.error || "Could not create list");
    }
  };

  const handleRename = async (listId: string) => {
    const clean = editName.trim();
    if (!clean) return;
    const res = await api.renameList(listId, clean, authToken);
    if (res.success && res.list) {
      setLists((prev) => prev.map((l) => (l.id === listId ? res.list! : l)));
      setEditingId(null);
      setToast("List renamed");
    } else {
      setToast(res.error || "Could not rename list");
    }
  };

  const handleDelete = async (listId: string) => {
    const ok = await api.deleteList(listId, authToken);
    if (ok) {
      setLists((prev) => prev.filter((l) => l.id !== listId));
      setToast("List deleted");
    } else {
      setToast("Could not delete list");
    }
  };

  const handleRemoveItem = async (listId: string, productId: string) => {
    const ok = await api.removeListItem(listId, productId, authToken);
    if (ok) {
      setLists((prev) =>
        prev.map((l) =>
          l.id === listId
            ? { ...l, items: l.items.filter((i) => i.productId !== productId) }
            : l
        )
      );
    }
  };

  const handleAddToCart = async (list: SavedList) => {
    setBusyId(list.id);
    const res = await api.addListToCart(list.id, authToken);
    setBusyId(null);
    if (!res.success) {
      setToast(res.error || "Could not add list to cart");
      return;
    }
    for (const entry of res.added) {
      setQty(entry.product.id, entry.quantity, entry.product);
    }
    if (res.added.length === 0) {
      setToast("No items in this list are currently in stock");
      return;
    }
    if (res.skipped.length > 0) {
      setToast(
        `Added ${res.added.length} item(s). Out of stock: ${res.skipped
          .map((s) => s.name)
          .join(", ")}`
      );
    } else {
      setToast(`Added all ${res.added.length} item(s) to cart`);
    }
    router.push("/(tabs)/cart");
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: topPadding + 6 }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backIcon}>
          <ArrowLeft size={20} color="#0f172a" />
        </TouchableOpacity>
        <ListChecks size={20} color={SEMART_COLORS.orange} />
        <Text style={styles.headerTitle}>My Kirana Lists</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.createBox}>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="New list name (e.g. Monthly Kirana)..."
            placeholderTextColor="#94a3b8"
            style={styles.input}
          />
          <TouchableOpacity
            style={[styles.createBtn, (!newName.trim() || creating) && { opacity: 0.5 }]}
            onPress={handleCreate}
            disabled={!newName.trim() || creating}
          >
            <Plus size={16} color="#fff" />
            <Text style={styles.createBtnText}>Create</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <ActivityIndicator size="large" color={SEMART_COLORS.orange} style={{ marginTop: 32 }} />
        ) : lists.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No saved lists yet</Text>
            <Text style={styles.emptySub}>
              Create a monthly kirana list above, or save any past order as a list.
            </Text>
          </View>
        ) : (
          lists.map((list) => (
            <View key={list.id} style={styles.card}>
              <View style={styles.cardHeader}>
                {editingId === list.id ? (
                  <View style={styles.editRow}>
                    <TextInput
                      value={editName}
                      onChangeText={setEditName}
                      style={[styles.input, { flex: 1 }]}
                    />
                    <TouchableOpacity onPress={() => handleRename(list.id)} style={styles.iconBtn}>
                      <Check size={16} color="#16a34a" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setEditingId(null)} style={styles.iconBtn}>
                      <X size={16} color="#64748b" />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    <Text style={styles.listTitle}>{list.name}</Text>
                    <View style={styles.headerActions}>
                      <TouchableOpacity
                        onPress={() => {
                          setEditingId(list.id);
                          setEditName(list.name);
                        }}
                        style={styles.iconBtn}
                      >
                        <Pencil size={15} color="#64748b" />
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDelete(list.id)} style={styles.iconBtn}>
                        <Trash2 size={15} color="#dc2626" />
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </View>

              {list.items.length === 0 ? (
                <Text style={styles.emptyListText}>No items in this list yet.</Text>
              ) : (
                list.items.map((item) => (
                  <View key={item.id} style={styles.itemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {item.product?.name ?? "Item"}
                      </Text>
                      <Text style={styles.itemSub}>
                        {item.product ? formatMoney(item.product.price) : ""} • Qty:{" "}
                        {Math.max(1, Math.round(item.qtyMilli / 1000))}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => handleRemoveItem(list.id, item.productId)}
                      style={styles.iconBtn}
                    >
                      <Trash2 size={14} color="#94a3b8" />
                    </TouchableOpacity>
                  </View>
                ))
              )}

              <TouchableOpacity
                style={[
                  styles.addAllBtn,
                  (list.items.length === 0 || busyId === list.id) && { opacity: 0.5 },
                ]}
                disabled={list.items.length === 0 || busyId === list.id}
                onPress={() => handleAddToCart(list)}
              >
                {busyId === list.id ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <>
                    <ShoppingCart size={15} color="#fff" />
                    <Text style={styles.addAllText}>ADD ALL TO CART</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          ))
        )}
      </ScrollView>

      {toast ? <Toast message={toast} onHide={() => setToast(null)} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f8fafc" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: SPACING.md,
    paddingBottom: 12,
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
  backIcon: { padding: 4 },
  headerTitle: { fontSize: 17, fontWeight: "900", color: "#0f172a" },
  content: { padding: SPACING.md, gap: 12, paddingBottom: 100 },
  createBox: {
    flexDirection: "row",
    gap: 8,
    backgroundColor: "#fff",
    padding: 10,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  input: {
    flex: 1,
    backgroundColor: "#f8fafc",
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: "#0f172a",
  },
  createBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: SEMART_COLORS.orange,
    paddingHorizontal: 12,
    borderRadius: RADII.sm,
  },
  createBtnText: { color: "#fff", fontSize: 12, fontWeight: "800" },
  emptyBox: {
    backgroundColor: "#fff",
    padding: 24,
    borderRadius: RADII.md,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  emptyTitle: { fontSize: 15, fontWeight: "800", color: "#0f172a", marginBottom: 4 },
  emptySub: { fontSize: 12, color: "#64748b", textAlign: "center" },
  card: {
    backgroundColor: "#fff",
    borderRadius: RADII.md,
    padding: 14,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 8,
    ...SHADOWS.card,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  editRow: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  listTitle: { fontSize: 15, fontWeight: "800", color: "#0f172a", flex: 1 },
  headerActions: { flexDirection: "row", gap: 4 },
  iconBtn: { padding: 6 },
  emptyListText: { fontSize: 12, color: "#94a3b8" },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
  },
  itemName: { fontSize: 13, fontWeight: "700", color: "#0f172a" },
  itemSub: { fontSize: 11, color: "#64748b" },
  addAllBtn: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: SEMART_COLORS.orange,
    borderRadius: RADII.sm,
    paddingVertical: 10,
  },
  addAllText: { color: "#fff", fontSize: 12, fontWeight: "900", letterSpacing: 0.4 },
});
