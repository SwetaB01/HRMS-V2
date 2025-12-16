
-- Create employee_bank_details table
CREATE TABLE IF NOT EXISTS employee_bank_details (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES user_profiles(id),
  account_holder_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  branch_name TEXT,
  ifsc_code TEXT NOT NULL,
  account_type TEXT DEFAULT 'Savings',
  is_primary BOOLEAN DEFAULT true,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_employee_bank_details_user_id ON employee_bank_details(user_id);
CREATE INDEX IF NOT EXISTS idx_employee_bank_details_is_primary ON employee_bank_details(is_primary);
CREATE INDEX IF NOT EXISTS idx_employee_bank_details_is_active ON employee_bank_details(is_active);
