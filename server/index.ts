import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { seedDatabase } from "./seed";
import { warmupDatabase, keepConnectionAlive, runCustomMigrations, db } from "./db";

const app = express();

declare module 'http' {
  interface IncomingMessage {
    rawBody: unknown
  }
}
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  // Warm up database connection on startup
  console.log('Warming up database connection...');
  await warmupDatabase();

  // Run custom migrations
  console.log('Running custom migrations...');
  const fs = await import('fs');
  const path = await import('path');
  const { sql: sqlTemplate } = await import('drizzle-orm');

  const migrationsDir = path.join(process.cwd(), 'migrations');
  const migrations = [
    '0001_add_salary_components.sql',
    '0002_add_employee_bank_details.sql',
    '0003_fix_payroll_columns.sql',
    '0006_add_new_leave_types.sql',
    '0007_remove_casual_earned_leaves.sql',
    '0008_add_compoff_lop_leave_types.sql',
    '0009_add_leave_carry_forward.sql',
    '0010_add_compoff_ledger.sql'
  ];

  for (const file of migrations) {
    const filePath = path.join(migrationsDir, file);
    if (fs.existsSync(filePath)) {
      const migrationSql = fs.readFileSync(filePath, 'utf-8');
      await db.execute(sqlTemplate.raw(migrationSql));
      console.log(`Executed migration: ${file}`);
    }
  }

  console.log('Custom migrations completed successfully');

  // Expire old Comp Offs on startup
  try {
    const { CompOffCalculator } = await import('./compoff-calculator');
    const expiredCount = await CompOffCalculator.expireOldCompOffs();
    console.log(`Expired ${expiredCount} old Comp Off records on startup`);
  } catch (error) {
    console.error('Failed to expire old Comp Offs on startup:', error);
  }

  const server = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, async () => {
    log(`serving on port ${port}`);

    // Seeding disabled - no auto-generated data will be created
    console.log('Database seeding is disabled. Create data manually through the application.');
  });
})();