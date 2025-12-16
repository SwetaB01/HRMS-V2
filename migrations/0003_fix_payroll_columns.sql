
-- Migration to fix payroll table column naming to match snake_case convention
-- Check and rename columns only if they exist in camelCase format

DO $$ 
BEGIN
  -- Check if camelCase columns exist and rename them
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'basicSalary') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "basicSalary" TO "basic_salary";
  END IF;
  
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'gross_salary') THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'grossSalary') THEN
      ALTER TABLE "payrolls" RENAME COLUMN "grossSalary" TO "gross_salary";
    END IF;
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'pfDeduction') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "pfDeduction" TO "pf_deduction";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'incomeTax') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "incomeTax" TO "income_tax";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'totalDeductions') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "totalDeductions" TO "total_deductions";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'netSalary') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "netSalary" TO "net_salary";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'lopDays') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "lopDays" TO "lop_days";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'lopAmount') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "lopAmount" TO "lop_amount";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'workingDays') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "workingDays" TO "working_days";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'presentDays') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "presentDays" TO "present_days";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'leaveDays') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "leaveDays" TO "leave_days";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'absentDays') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "absentDays" TO "absent_days";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'weeklyOffs') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "weeklyOffs" TO "weekly_offs";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'generatedAt') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "generatedAt" TO "generated_at";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'approvedBy') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "approvedBy" TO "approved_by";
  END IF;
  
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'payrolls' AND column_name = 'approvedAt') THEN
    ALTER TABLE "payrolls" RENAME COLUMN "approvedAt" TO "approved_at";
  END IF;
END $$;
