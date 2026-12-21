CREATE TABLE "TerminalInvoiceBlock" (
    "terminalId" TEXT NOT NULL REFERENCES "Terminal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "prefix" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "start" INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    PRIMARY KEY ("terminalId", "prefix", "fy", "start")
);

INSERT INTO "TerminalInvoiceBlock" ("terminalId", "prefix", "fy", "start", "end")
SELECT id, "offlineBlockPrefix", "offlineBlockFy", "offlineBlockStart", "offlineBlockEnd"
FROM "Terminal"
WHERE "offlineBlockPrefix" IS NOT NULL AND "offlineBlockFy" IS NOT NULL
  AND "offlineBlockStart" IS NOT NULL AND "offlineBlockEnd" IS NOT NULL;
