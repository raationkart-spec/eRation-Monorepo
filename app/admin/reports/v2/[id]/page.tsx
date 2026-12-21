import { notFound } from "next/navigation";
import { getReport } from "@/lib/reports/registry";
import ReportViewer from "@/components/admin/reports/ReportViewer";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const def = getReport(id);
  if (!def) notFound();
  return (
    <ReportViewer
      meta={{
        id: def.id,
        title: def.title,
        description: def.description,
        viewer: def.viewer ?? "table",
        filters: def.filters ?? [],
        columnCount: def.columns.length,
      }}
    />
  );
}
