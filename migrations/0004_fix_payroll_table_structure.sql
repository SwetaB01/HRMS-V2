
-- Drop and recreate payrolls table with correct snake_case column names
DROP TABLE IF EXISTS payrolls CASCADE;

CREATE TABLE payrolls (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES user_profiles(id),
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  basic_salary TEXT NOT NULL,
  allowances TEXT DEFAULT '0',
  deductions TEXT DEFAULT '0',
  reimbursements TEXT DEFAULT '0',
  lop_days TEXT DEFAULT '0',
  lop_amount TEXT DEFAULT '0',
  gross_salary TEXT NOT NULL,
  pf_deduction TEXT DEFAULT '0',
  income_tax TEXT DEFAULT '0',
  total_deductions TEXT DEFAULT '0',
  net_salary TEXT NOT NULL,
  working_days INTEGER DEFAULT 0,
  present_days TEXT DEFAULT '0',
  leave_days TEXT DEFAULT '0',
  absent_days TEXT DEFAULT '0',
  weekly_offs INTEGER DEFAULT 0,
  holidays INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Draft',
  generated_at TIMESTAMP DEFAULT NOW(),
  approved_by VARCHAR REFERENCES user_profiles(id),
  approved_at TIMESTAMP
);

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_payrolls_user_id ON payrolls(user_id);
CREATE INDEX IF NOT EXISTS idx_payrolls_month_year ON payrolls(month, year);
CREATE INDEX IF NOT EXISTS idx_payrolls_status ON payrolls(status);
