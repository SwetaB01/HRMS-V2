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

-- Migration to add employee bank details table
CREATE TABLE IF NOT EXISTS "employee_bank_details" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" varchar NOT NULL REFERENCES "user_profiles"("id"),
  "account_holder_name" text NOT NULL,
  "account_number" text NOT NULL,
  "bank_name" text NOT NULL,
  "branch_name" text,
  "ifsc_code" text NOT NULL,
  "account_type" text DEFAULT 'Savings',
  "is_primary" boolean DEFAULT true,
  "is_active" boolean DEFAULT true,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now()
);

-- Fix payroll table schema - ensure all columns use snake_case as expected by Drizzle
ALTER TABLE "payrolls" RENAME COLUMN "basicSalary" TO "basic_salary";
ALTER TABLE "payrolls" RENAME COLUMN "grossSalary" TO "gross_salary";
ALTER TABLE "payrolls" RENAME COLUMN "pfDeduction" TO "pf_deduction";
ALTER TABLE "payrolls" RENAME COLUMN "incomeTax" TO "income_tax";
ALTER TABLE "payrolls" RENAME COLUMN "totalDeductions" TO "total_deductions";
ALTER TABLE "payrolls" RENAME COLUMN "netSalary" TO "net_salary";
ALTER TABLE "payrolls" RENAME COLUMN "lopDays" TO "lop_days";
ALTER TABLE "payrolls" RENAME COLUMN "lopAmount" TO "lop_amount";
ALTER TABLE "payrolls" RENAME COLUMN "workingDays" TO "working_days";
ALTER TABLE "payrolls" RENAME COLUMN "presentDays" TO "present_days";
ALTER TABLE "payrolls" RENAME COLUMN "leaveDays" TO "leave_days";
ALTER TABLE "payrolls" RENAME COLUMN "absentDays" TO "absent_days";
ALTER TABLE "payrolls" RENAME COLUMN "weeklyOffs" TO "weekly_offs";
ALTER TABLE "payrolls" RENAME COLUMN "generatedAt" TO "generated_at";
ALTER TABLE "payrolls" RENAME COLUMN "approvedBy" TO "approved_by";
ALTER TABLE "payrolls" RENAME COLUMN "approvedAt" TO "approved_at";