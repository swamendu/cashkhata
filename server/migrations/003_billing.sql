-- Billing: the number is drawn in the same transaction as the bill.
ALTER TABLE invoices ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_request ON invoices(request_id);
ALTER TABLE invoices ADD COLUMN billed_by TEXT;
ALTER TABLE sale_requests ADD COLUMN billed_at TEXT;
