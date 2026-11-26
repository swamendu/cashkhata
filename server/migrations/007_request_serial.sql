-- The rep reserves a specific unit; the bill must carry its serial.
ALTER TABLE sale_requests ADD COLUMN stock_unit_id TEXT;
