import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { getReport } from "@/lib/reports/registry";
import type { ReportFilterDef } from "@/lib/reports/types";
import ReportViewer from "@/components/admin/reports/ReportViewer";

async function resolveFilters(id: string, filters: ReportFilterDef[]): Promise<ReportFilterDef[]> {
  if (id === "cash-book") {
    const staff = await db.user.findMany({
      where: { isActive: true, role: { in: ["ADMIN", "MANAGER", "CASHIER"] } },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    });
    return filters.map((f) =>
      f.key === "cashierId"
        ? {
            ...f,
            options: [
              { value: "", label: "All cashiers" },
              ...staff.map((u) => ({ value: u.id, label: u.name || u.email || u.id })),
            ],
          }
        : f
    );
  }
  if (id === "stock-summary") {
    const cats = await db.category.findMany({
      where: { isActive: true },
      select: { slug: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return filters.map((f) =>
      f.key === "category"
        ? {
            ...f,
            options: [{ value: "", label: "All categories" }, ...cats.map((c) => ({ value: c.slug, label: c.name }))],
          }
        : f
    );
  }
  if (id === "stock-ledger") {
    const prods = await db.product.findMany({
      where: { isActive: true, storeId: "main" },
      select: { id: true, name: true, unit: true },
      orderBy: { name: "asc" },
      take: 1000,
    });
    return filters.map((f) =>
      f.key === "productId"
        ? {
            ...f,
            options: [
              { value: "", label: "Select a product..." },
              ...prods.map((p) => ({ value: p.id, label: `${p.name} (${p.unit})` })),
            ],
          }
        : f
    );
  }
  return filters;
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const def = getReport(id);
  if (!def) notFound();
  const filters = await resolveFilters(id, def.filters ?? []);

  return (
    <ReportViewer
      meta={{
        id: def.id,
        title: def.title,
        description: def.description,
        viewer: def.viewer ?? "table",
        filters,
        columnCount: def.columns.length,
      }}
    />
  );
}
