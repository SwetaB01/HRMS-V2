
-- Create Comp Off Ledger table
CREATE TABLE IF NOT EXISTS comp_off_ledger (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  attendance_id VARCHAR REFERENCES attendance(id) ON DELETE SET NULL,
  earned_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  comp_off_days NUMERIC(3,1) NOT NULL CHECK (comp_off_days IN (0.5, 1.0)),
  used_days NUMERIC(3,1) DEFAULT 0 CHECK (used_days >= 0 AND used_days <= comp_off_days),
  status VARCHAR NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Expired', 'Fully Used')),
  created_at TIMESTAMP DEFAULT NOW()
);

-- Create index for faster queries
CREATE INDEX idx_compoff_user_status ON comp_off_ledger(user_id, status);
CREATE INDEX idx_compoff_expiry ON comp_off_ledger(expiry_date, status);
