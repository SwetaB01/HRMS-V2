
-- Create leave carry forward table
CREATE TABLE IF NOT EXISTS leave_carry_forward (
  id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR NOT NULL REFERENCES user_profiles(id),
  leave_type_id VARCHAR NOT NULL REFERENCES leave_types(id),
  from_year INTEGER NOT NULL,
  to_year INTEGER NOT NULL,
  available_leaves NUMERIC NOT NULL,
  carried_forward_leaves NUMERIC NOT NULL,
  lapsed_leaves NUMERIC NOT NULL,
  processed_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(user_id, leave_type_id, from_year, to_year)
);

-- Add index for faster queries
CREATE INDEX IF NOT EXISTS idx_carry_forward_user_year ON leave_carry_forward(user_id, to_year);
