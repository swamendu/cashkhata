-- A tax invoice prints the buyer's address; the counter needs somewhere to keep it.
ALTER TABLE customers ADD COLUMN address TEXT;
ALTER TABLE customers ADD COLUMN pincode TEXT;
