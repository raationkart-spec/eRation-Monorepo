import { NextRequest, NextResponse } from "next/server";
import { assertAuthorizedRoles } from "@/lib/authGuard";
import { db } from "@/lib/db";
import { readLegacyRollbackRows, rollbackImportStock } from "@/lib/inventory/importRollback";
import { MILLI_PER_UNIT } from "@/lib/inventory/quantity";
import type { ImportRollbackRow } from "@/lib/inventory/types";

export const maxDuration = 300;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await assertAuthorizedRoles(["ADMIN"]);
    if (!authCheck.authorized) return authCheck.response!;
    const actor = authCheck.user!;

    const { id } = await params;
    const importRecord = await db.inventoryImport.findUnique({
      where: { id },
    });

    if (!importRecord) {
      return NextResponse.json({ error: "Import record not found" }, { status: 404 });
    }

    if (importRecord.status === "ROLLED_BACK") {
      return NextResponse.json(
        { error: "This import has already been rolled back" },
        { status: 400 }
      );
    }

    const storedRows = importRecord.rollbackRows as
      (ImportRollbackRow | (Omit<ImportRollbackRow, "deltaMilli"> & { delta: number }))[] | null;
    const rows = storedRows?.map((row) => {
      if ("deltaMilli" in row) return row;
      const { delta, ...rest } = row;
      return { ...rest, deltaMilli: delta * MILLI_PER_UNIT };
    }) ??
      readLegacyRollbackRows(
        importRecord.summary,
        importRecord.createdCount + importRecord.updatedCount
      );
    if (!rows) {
      return NextResponse.json(
        { error: "Complete rollback data is unavailable for this import" },
        { status: 409 }
      );
    }

    const rolledBack = await db.$transaction(async (tx) => {
      const claim = await tx.inventoryImport.updateMany({
        where: { id, status: "COMMITTED" },
        data: { status: "ROLLED_BACK" },
      });
      if (claim.count === 0) return false;

      await rollbackImportStock(tx, rows, id, actor.id);
      return true;
    }, { timeout: 270_000, maxWait: 5_000 });

    if (!rolledBack) {
      return NextResponse.json({ error: "Import is no longer eligible for rollback" }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      message: `Successfully rolled back ${rows.length} imported rows`,
      revertedCount: rows.length,
      importId: id,
    });
  } catch (error) {
    console.error("POST /api/admin/inventory/import/[id]/rollback error:", error);
    return NextResponse.json(
      { error: "Failed to rollback inventory import" },
      { status: 500 }
    );
  }
}
