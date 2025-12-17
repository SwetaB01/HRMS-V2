
-- Add new leave types
INSERT INTO leave_types (id, name, max_consecutive_days, is_carry_forward)
VALUES 
  (gen_random_uuid(), 'Planned Leave', NULL, false),
  (gen_random_uuid(), 'Public Holiday', NULL, false)
ON CONFLICT (name) DO NOTHING;
