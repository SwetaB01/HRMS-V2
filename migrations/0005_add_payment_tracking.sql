
-- Add payment tracking columns to reimbursements table
ALTER TABLE reimbursements 
ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'Pending',
ADD COLUMN IF NOT EXISTS payment_date TIMESTAMP,
ADD COLUMN IF NOT EXISTS payment_reference TEXT;
