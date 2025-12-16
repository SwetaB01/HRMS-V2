
-- Create salary_components table
CREATE TABLE IF NOT EXISTS "salary_components" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true,
	CONSTRAINT "salary_components_name_unique" UNIQUE("name")
);

-- Create employee_compensation table if it doesn't exist
CREATE TABLE IF NOT EXISTS "employee_compensation" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"component_id" varchar NOT NULL,
	"amount" numeric NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now()
);

-- Add foreign key constraints
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'employee_compensation_user_id_user_profiles_id_fk'
    ) THEN
        ALTER TABLE "employee_compensation" ADD CONSTRAINT "employee_compensation_user_id_user_profiles_id_fk" 
        FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("id") ON DELETE no action ON UPDATE no action;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'employee_compensation_component_id_salary_components_id_fk'
    ) THEN
        ALTER TABLE "employee_compensation" ADD CONSTRAINT "employee_compensation_component_id_salary_components_id_fk" 
        FOREIGN KEY ("component_id") REFERENCES "public"."salary_components"("id") ON DELETE no action ON UPDATE no action;
    END IF;
END $$;
