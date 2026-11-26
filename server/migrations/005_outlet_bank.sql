-- Bank details print on every invoice; they belong to the outlet, not the template.
ALTER TABLE outlets ADD COLUMN bank_account_name TEXT;
ALTER TABLE outlets ADD COLUMN bank_account_no TEXT;
ALTER TABLE outlets ADD COLUMN bank_ifsc TEXT;
