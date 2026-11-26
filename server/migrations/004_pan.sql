-- The seller's PAN prints on every tax invoice, beside the GSTIN.
ALTER TABLE gst_registrations ADD COLUMN pan TEXT;
