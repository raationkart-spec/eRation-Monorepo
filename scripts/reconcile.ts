import { db } from "../lib/db";
import { runReconcile } from "../lib/integrity/reconcile";

async function main() {
  const rows = await runReconcile(db);

  if (rows.length === 0) {
    console.log("No ledger drift found.");
    return;
  }
  for (const row of rows) {
    console.error(`${row.ledger} ${row.id}: recorded=${row.recorded}, expected=${row.expected}`);
  }
  process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
