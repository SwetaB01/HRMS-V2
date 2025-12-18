
-- First, delete all holidays for years 2025 and 2027
DELETE FROM holidays 
WHERE EXTRACT(YEAR FROM from_date::date) IN (2025, 2027);

-- Delete any existing 2026 holidays to avoid duplicates
DELETE FROM holidays 
WHERE EXTRACT(YEAR FROM from_date::date) = 2026;

-- Insert 2026 holidays
INSERT INTO holidays (id, name, from_date, to_date, total_holidays, type, company_id) VALUES
  (gen_random_uuid(), 'New Year', '2026-01-01', '2026-01-01', 1, 'National', NULL),
  (gen_random_uuid(), 'Makar Sankranti', '2026-01-14', '2026-01-14', 1, 'National', NULL),
  (gen_random_uuid(), 'Happy Republic Day', '2026-01-26', '2026-01-26', 1, 'National', NULL),
  (gen_random_uuid(), 'Holi', '2026-03-06', '2026-03-06', 1, 'National', NULL),
  (gen_random_uuid(), 'Rakhi', '2026-08-09', '2026-08-09', 1, 'National', NULL),
  (gen_random_uuid(), 'Gandhi Jayanti', '2026-10-02', '2026-10-02', 1, 'National', NULL),
  (gen_random_uuid(), 'Dussehra', '2026-10-22', '2026-10-22', 1, 'National', NULL),
  (gen_random_uuid(), 'Goverdhan Pooja', '2026-11-09', '2026-11-09', 1, 'National', NULL),
  (gen_random_uuid(), 'Bhai Dooj', '2026-11-11', '2026-11-11', 1, 'National', NULL),
  (gen_random_uuid(), 'Christmas', '2026-12-25', '2026-12-25', 1, 'National', NULL);
