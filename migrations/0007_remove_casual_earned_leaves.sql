
-- Remove Casual Leave and Earned Leave types
DELETE FROM leave_types WHERE name IN ('Casual Leave', 'Earned Leave');
