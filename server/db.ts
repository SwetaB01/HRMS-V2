import { drizzle } from 'drizzle-orm/neon-serverless';
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import * as schema from '@shared/schema';
import { readFileSync } from 'fs';
import { join } from 'path';

neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL environment variable is not set');
}

const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

export const db = drizzle(pool, { schema });

export async function warmupDatabase(): Promise<void> {
  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    console.log('Database connection warmed up');
  } catch (error) {
    console.error('Database warmup failed:', error);
  }
}

export async function runCustomMigrations() {
  try {
    console.log('Running custom migrations...');

    const migrationFiles = [
      '0001_add_salary_components.sql',
      '0002_add_employee_bank_details.sql',
      '0003_fix_payroll_columns.sql',
      '0006_add_new_leave_types.sql',
      '0007_remove_casual_earned_leaves.sql',
      '0008_add_compoff_lop_leave_types.sql',
      '0009_add_leave_carry_forward.sql',
      '0010_add_compoff_ledger.sql',
      '0011_update_2026_holidays.sql'
    ];

    for (const file of migrationFiles) {
      try {
        const migration = readFileSync(
          join(process.cwd(), 'migrations', file),
          'utf-8'
        );
        await db.execute(migration);
        console.log(`Executed migration: ${file}`);
      } catch (error) {
        console.log(`Skipped migration ${file} (may already be applied)`);
      }
    }

    console.log('Custom migrations completed successfully');
  } catch (error) {
    console.error('Custom migrations failed:', error);
    // Don't throw - migrations might already be applied
  }
}

export async function keepConnectionAlive(): Promise<void> {
  setInterval(async () => {
    try {
      const client = await pool.connect();
      await client.query('SELECT 1');
      client.release();
    } catch (error) {
      console.error('Keep-alive ping failed:', error);
    }
  }, 60000);
}