
-- Add Comp-Off and Loss of Pay (LOP) leave types
INSERT INTO leave_types (id, name, max_consecutive_days, is_carry_forward)
VALUES 
  (gen_random_uuid(), 'Comp-Off', NULL, false),
  (gen_random_uuid(), 'Loss of Pay (LOP)', NULL, false)
ON CONFLICT (name) DO NOTHING;
