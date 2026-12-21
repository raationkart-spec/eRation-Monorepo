-- Needed to bound late offline sales to invoice blocks reserved while the shift was open.
ALTER TABLE "TerminalInvoiceBlock" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
