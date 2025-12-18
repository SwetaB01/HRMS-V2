
-- Enable UUID extension if not already enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- First, delete all holidays for years 2025 and 2027
DELETE FROM holidays 
WHERE EXTRACT(YEAR FROM from_date::date) IN (2025, 2027);

-- Delete any existing 2026 holidays to avoid duplicates
DELETE FROM holidays 
WHERE EXTRACT(YEAR FROM from_date::date) = 2026;

-- Insert 2026 holidays with explicit UUIDs
INSERT INTO holidays (id, name, from_date, to_date, total_holidays, type, company_id) VALUES
  (uuid_generate_v4(), 'New Year', '2026-01-01', '2026-01-01', 1, 'National', NULL),
  (uuid_generate_v4(), 'Makar Sankranti', '2026-01-14', '2026-01-14', 1, 'National', NULL),
  (uuid_generate_v4(), 'Happy Republic Day', '2026-01-26', '2026-01-26', 1, 'National', NULL),
  (uuid_generate_v4(), 'Holi', '2026-03-06', '2026-03-06', 1, 'National', NULL),
  (uuid_generate_v4(), 'Rakhi', '2026-08-09', '2026-08-09', 1, 'National', NULL),
  (uuid_generate_v4(), 'Gandhi Jayanti', '2026-10-02', '2026-10-02', 1, 'National', NULL),
  (uuid_generate_v4(), 'Dussehra', '2026-10-22', '2026-10-22', 1, 'National', NULL),
  (uuid_generate_v4(), 'Goverdhan Pooja', '2026-11-09', '2026-11-09', 1, 'National', NULL),
  (uuid_generate_v4(), 'Bhai Dooj', '2026-11-11', '2026-11-11', 1, 'National', NULL),
  (uuid_generate_v4(), 'Christmas', '2026-12-25', '2026-12-25', 1, 'National', NULL);
