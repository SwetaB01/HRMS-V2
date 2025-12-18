import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertUserProfileSchema, insertLeaveSchema, insertHolidaySchema, insertReimbursementSchema, insertPayrollSchema, reimbursements } from "@shared/schema";
import bcrypt from "bcryptjs";
import { emailService } from "./email";
import session from "express-session";
import multer from "multer";
import path from "path";
import { db } from "./db";

// Simple in-memory session store (for production, use Redis or database-backed store)
import MemoryStore from 'memorystore';

declare module 'express-session' {
  interface SessionData {
    userId: string;
    userRole?: { accessLevel: string; roleName: string };
  }
}

const SessionStore = MemoryStore(session);

export async function registerRoutes(app: Express): Promise<Server> {
  // Configure multer for file uploads
  const storage_multer = multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, 'attached_assets/');
    },
    filename: function (req, file, cb) {
      const uniqueSuffix = Date.now() + '_' + Math.round(Math.random() * 1E9);
      cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
  });

  const upload = multer({
    storage: storage_multer,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: function (req, file, cb) {
      const allowedTypes = /jpeg|jpg|png|pdf/;
      const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
      const mimetype = allowedTypes.test(file.mimetype);

      if (mimetype && extname) {
        return cb(null, true);
      } else {
        cb(new Error('Only .png, .jpg, .jpeg and .pdf files are allowed!'));
      }
    }
  });

  // Setup session middleware
  app.use(session({
    secret: process.env.SESSION_SECRET || 'midcai-hrms-secret-key-change-in-production',
    resave: false,
    saveUninitialized: false,
    store: new SessionStore({
      checkPeriod: 86400000 // prune expired entries every 24h
    }),
    cookie: {
      secure: false, // Set to false for development
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    }
  }));

  // Middleware to check authentication
  const requireAuth = (req: any, res: any, next: any) => {
    if (!req.session.userId) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    next();
  };

  // Flexible role-based access control middleware
  // Accepts array of allowed access levels (Admin, HR, Manager, Accountant, Employee)
  const allowRoles = (...allowedAccessLevels: string[]) => {
    return async (req: any, res: any, next: any) => {
      if (!req.session.userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      try {
        const user = await storage.getUserProfile(req.session.userId);
        if (!user || !user.roleId) {
          return res.status(403).json({ message: "Access denied. Role not assigned." });
        }

        const role = await storage.getUserRole(user.roleId);
        if (!role) {
          return res.status(403).json({ message: "Access denied. Invalid role." });
        }

        // Admin has access to everything
        if (role.accessLevel === 'Admin') {
          return next();
        }

        // Check if user's access level is in the allowed list
        if (!allowedAccessLevels.includes(role.accessLevel)) {
          return res.status(403).json({
            message: `Access denied. This action requires ${allowedAccessLevels.join(' or ')} role.`
          });
        }

        next();
      } catch (error) {
        console.error('Role check error:', error);
        res.status(500).json({ message: "Failed to verify access permissions" });
      }
    };
  };

  // Helper middleware for common permission combinations
  const requireAdmin = allowRoles('Admin');
  const requireHROrAdmin = allowRoles('HR', 'Admin');
  const requireManagerOrHROrAdmin = allowRoles('Manager', 'HR', 'Admin');
  const requireAccountantOrAdmin = allowRoles('Accountant', 'Admin');
  const requireManagerOrHROrAccountantOrAdmin = allowRoles('Manager', 'HR', 'Accountant', 'Admin');

  // Logout endpoint
  app.post("/api/auth/logout", async (req, res) => {
    try {
      req.session.destroy((err) => {
        if (err) {
          console.error('Session destruction error:', err);
          return res.status(500).json({ message: "Logout failed" });
        }
        res.clearCookie('connect.sid'); // Clear the session cookie
        res.json({ message: "Logged out successfully" });
      });
    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({ message: "Logout failed" });
    }
  });

  // Get current user profile
  app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const userId = req.session.userId;
      const user = await storage.getUserProfile(userId);

      if (!user) {
        // Clear invalid session
        req.session.destroy(() => {});
        return res.status(404).json({ message: "User not found" });
      }

      // Get user role information and update session
      let roleName = 'Employee';
      let accessLevel = 'Employee';
      if (user.roleId) {
        const role = await storage.getUserRole(user.roleId);
        if (role) {
          roleName = role.roleName;
          accessLevel = role.accessLevel;
          // Update session with latest role info
          req.session.userRole = {
            accessLevel: role.accessLevel,
            roleName: role.roleName
          };
        }
      }

      const userResponse = {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        username: user.username,
        roleName,
        accessLevel,
        roleId: user.roleId,
        departmentId: user.departmentId,
        managerId: user.managerId,
      };

      res.json(userResponse);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user profile" });
    }
  });

  // Authentication Routes
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { username, password } = req.body;

      const user = await storage.getUserProfileByUsername(username);
      if (!user) {
        return res.status(401).json({ message: "Invalid credentials" });
      }

      // Compare hashed passwords
      const isValidPassword = await bcrypt.compare(password, user.passwordHash);
      if (!isValidPassword) {
        return res.status(401).json({ message: "Invalid credentials" });
      }

      // Check if user account is active
      if (user.status !== "Active") {
        return res.status(403).json({ message: "Account is inactive. Please contact administrator." });
      }

      // Get user role information and store in session
      let roleName = 'Employee';
      let roleInfo = null;
      if (user.roleId) {
        const role = await storage.getUserRole(user.roleId);
        if (role) {
          roleName = role.roleName;
          roleInfo = {
            accessLevel: role.accessLevel,
            roleName: role.roleName
          };
        }
      }

      // Store user ID and role in session
      req.session.userId = user.id;
      req.session.userRole = roleInfo;

      // Save session explicitly to ensure it persists
      await new Promise<void>((resolve, reject) => {
        req.session.save((err) => {
          if (err) reject(err);
          else resolve();
        });
      });

      const userResponse = {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        username: user.username,
        roleName,
      };

      res.json(userResponse);
    } catch (error) {
      res.status(500).json({ message: "Login failed" });
    }
  });

  // Role routes - Admin only per permission matrix
  app.get("/api/roles", requireAdmin, async (req, res) => {
    try {
      const roles = await storage.getAllUserRoles();
      res.json(roles);
    } catch (error: any) {
      console.error("Failed to fetch roles:", error);
      res.status(500).json({ message: error.message || "Failed to fetch roles" });
    }
  });

  app.post("/api/roles", requireAdmin, async (req, res) => {
    try {
      const role = await storage.createUserRole(req.body);
      res.status(201).json(role);
    } catch (error: any) {
      console.error("Failed to create role:", error);
      res.status(400).json({ message: error.message || "Failed to create role" });
    }
  });

  app.put("/api/roles/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const role = await storage.updateRole(id, req.body);
      if (!role) {
        return res.status(404).json({ message: "Role not found" });
      }
      res.json(role);
    } catch (error: any) {
      console.error("Failed to update role:", error);
      res.status(400).json({ message: error.message || "Failed to update role" });
    }
  });

  app.delete("/api/roles/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;

      // Check if role exists
      const role = await storage.getUserRole(id);
      if (!role) {
        return res.status(404).json({ message: "Role not found" });
      }

      // Check if any employees are assigned to this role
      const employees = await storage.getAllUserProfiles();
      const hasEmployees = employees.some(emp => emp.roleId === id);

      if (hasEmployees) {
        return res.status(400).json({
          message: "Cannot delete role. Employees are assigned to this role."
        });
      }

      await storage.deleteRole(id);
      res.status(204).send();
    } catch (error: any) {
      console.error("Failed to delete role:", error);
      res.status(400).json({ message: error.message || "Failed to delete role" });
    }
  });


  // Employee Management Routes - Managers, HR, Accountant and Admin can view; HR and Admin can manage
  app.get("/api/employees", requireManagerOrHROrAccountantOrAdmin, async (req, res) => {
    try {
      const employees = await storage.getAllUserProfiles();

      // Remove passwordHash from all employee records before returning
      const sanitizedEmployees = employees.map(({ passwordHash, ...employee }) => employee);

      res.json(sanitizedEmployees);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch employees" });
    }
  });

  app.post("/api/employees", requireAdmin, async (req, res) => {
    try {
      // Validate request body with schema (it expects password field)
      const validated = insertUserProfileSchema.parse(req.body);

      // Store the plain password before hashing for email notification
      const plainPassword = validated.password;

      // Create employee with validated data (storage will hash password)
      const employee = await storage.createUserProfile(validated);

      // Auto-assign leaves if joining date is between Jan 1-15, 2025
      if (employee.joiningDate) {
        const joiningDate = new Date(employee.joiningDate);
        const year = joiningDate.getFullYear();
        const month = joiningDate.getMonth(); // 0-indexed (0 = January)
        const day = joiningDate.getDate();

        // Check if joining between Jan 1-15, 2025
        if (year === 2025 && month === 0 && day >= 1 && day <= 15) {
          console.log(`Auto-assigning leaves for employee ${employee.id} who joined on ${employee.joiningDate}`);

          // Get leave types
          const allLeaveTypes = await storage.getAllLeaveTypes();
          const sickLeave = allLeaveTypes.find(lt => lt.name === 'Sick Leave');
          const plannedLeave = allLeaveTypes.find(lt => lt.name === 'Planned Leave');
          const publicHoliday = allLeaveTypes.find(lt => lt.name === 'Public Holiday');

          // Assign leaves for the next year (2026)
          const leaveYear = 2026;
          const fullYearMonths = 12;

          try {
            // Assign Sick Leave (0.5 per month for full year)
            if (sickLeave) {
              const sickLeaveDays = (0.5 * fullYearMonths).toFixed(1);
              await storage.createLeaveLedger({
                userId: employee.id,
                leaveTypeId: sickLeave.id,
                totalLeaves: sickLeaveDays,
                usedLeaves: "0",
                year: leaveYear,
              });
              console.log(`Assigned ${sickLeaveDays} Sick Leave days for year ${leaveYear}`);
            }

            // Assign Planned Leave (2 per month for full year)
            if (plannedLeave) {
              const plannedLeaveDays = (2 * fullYearMonths).toString();
              await storage.createLeaveLedger({
                userId: employee.id,
                leaveTypeId: plannedLeave.id,
                totalLeaves: plannedLeaveDays,
                usedLeaves: "0",
                year: leaveYear,
              });
              console.log(`Assigned ${plannedLeaveDays} Planned Leave days for year ${leaveYear}`);
            }

            // Assign Public Holiday dynamically based on DOJ
            if (publicHoliday) {
              const publicHolidayDays = await calculatePublicHolidaysForEmployee(
                employee.id,
                employee.joiningDate,
                leaveYear
              );
              
              await storage.createLeaveLedger({
                userId: employee.id,
                leaveTypeId: publicHoliday.id,
                totalLeaves: publicHolidayDays.toString(),
                usedLeaves: "0",
                year: leaveYear,
              });
              console.log(`Assigned ${publicHolidayDays} Public Holiday days for year ${leaveYear} based on DOJ`);
            }
          } catch (leaveAssignmentError) {
            console.error('Failed to auto-assign leaves:', leaveAssignmentError);
            // Continue even if leave assignment fails
          }
        }
      }

      // Send welcome email to new employee
      try {
        if (employee.email && plainPassword) {
          await emailService.sendNewEmployeeWelcome(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            employee.username,
            plainPassword,
            employee.joiningDate || undefined
          );
        }
      } catch (emailError) {
        console.error('Failed to send welcome email to new employee:', emailError);
        // Continue even if email fails - don't block employee creation
      }

      // Return employee data without password hash
      const { passwordHash, ...employeeData } = employee;
      res.status(201).json(employeeData);
    } catch (error: any) {
      console.error('Employee creation error:', error);
      if (error.name === 'ZodError') {
        return res.status(400).json({
          message: "Validation failed",
          errors: error.errors
        });
      }
      res.status(400).json({ message: "Failed to create employee" });
    }
  });

  app.patch("/api/employees/:id", requireHROrAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const { password, managerId, ...otherFields } = req.body;

      // Build update payload - include password only if provided
      const updates: any = { ...otherFields };
      if (password && password.trim()) {
        updates.password = password;
      }

      // Validate the update payload (partial schema validation)
      // For PATCH, we only validate fields that are present
      const updateSchema = insertUserProfileSchema.partial();
      const validated = updateSchema.parse(updates);

      // Update employee (storage will hash password if provided)
      const employee = await storage.updateUserProfile(id, validated);
      if (!employee) {
        return res.status(404).json({ message: "Employee not found" });
      }

      // Handle manager assignment separately if managerId is provided
      let finalEmployee = employee;
      if (managerId !== undefined) {
        if (managerId === "" || managerId === null) {
          // Clear the manager assignment
          const clearedEmployee = await storage.updateUserProfile(id, { managerId: null });
          if (clearedEmployee) {
            finalEmployee = clearedEmployee;
          }
        } else {
          // Assign the manager using the proper validation logic
          try {
            const assignedEmployee = await storage.assignManager(id, managerId);
            if (assignedEmployee) {
              finalEmployee = assignedEmployee;
            }
          } catch (error: any) {
            console.error('Manager assignment error:', error);
            // If manager assignment fails, return error
            return res.status(400).json({ 
              message: error.message || "Failed to assign manager" 
            });
          }
        }
      }

      // Return employee data without password hash
      const { passwordHash, ...employeeData } = finalEmployee;
      res.json(employeeData);
    } catch (error: any) {
      console.error('Employee update error:', error);
      if (error.name === 'ZodError') {
        return res.status(400).json({
          message: "Validation failed",
          errors: error.errors
        });
      }
      res.status(400).json({ message: "Failed to update employee" });
    }
  });

  app.delete("/api/employees/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.session.userId!;

      // Prevent deleting yourself
      if (id === currentUserId) {
        return res.status(400).json({ message: "You cannot delete your own account" });
      }

      const deleted = await storage.deleteUserProfile(id);
      if (!deleted) {
        return res.status(404).json({ message: "Employee not found" });
      }
      res.status(204).send();
    } catch (error: any) {
      console.error('Employee deletion error:', error);
      res.status(500).json({ message: error.message || "Failed to delete employee" });
    }
  });

  // Hierarchy Routes
  // Assign manager to employee - HR and Admin only
  app.post("/api/employees/:employeeId/assign-manager", requireHROrAdmin, async (req, res) => {
    try {
      const { employeeId } = req.params;
      const { managerId } = req.body;

      if (!managerId) {
        return res.status(400).json({ message: "Manager ID is required" });
      }

      const updatedEmployee = await storage.assignManager(employeeId, managerId);

      if (!updatedEmployee) {
        return res.status(404).json({ message: "Failed to assign manager" });
      }

      // Remove passwordHash before returning
      const { passwordHash, ...employeeData } = updatedEmployee;
      res.json({
        message: "Manager assigned successfully",
        employee: employeeData
      });
    } catch (error: any) {
      console.error('Manager assignment error:', error);
      res.status(400).json({ message: error.message || "Failed to assign manager" });
    }
  });

  // Get subordinates of a manager - Managers can see their subordinates, HR/Admin can see all
  app.get("/api/employees/:managerId/subordinates", allowRoles('Admin', 'HR', 'Manager'), async (req, res) => {
    try {
      const { managerId } = req.params;
      const currentUserId = req.session.userId!;
      let userRole = req.session.userRole;

      // Fallback: fetch role from storage if not in session
      if (!userRole) {
        const user = await storage.getUserProfile(currentUserId);
        if (user?.roleId) {
          const role = await storage.getUserRole(user.roleId);
          if (role) {
            userRole = {
              accessLevel: role.accessLevel,
              roleName: role.roleName
            };
            req.session.userRole = userRole;
          }
        }
      }

      // Managers can only view their own subordinates, HR/Admin can view any manager's subordinates
      if (userRole?.accessLevel === 'Manager' && managerId !== currentUserId) {
        return res.status(403).json({ message: "You can only view your own subordinates" });
      }

      const subordinates = await storage.getSubordinates(managerId);

      // Remove passwordHash from all subordinates
      const sanitizedSubordinates = subordinates.map(({ passwordHash, ...employee }) => employee);

      res.json(sanitizedSubordinates);
    } catch (error: any) {
      console.error('Get subordinates error:', error);
      res.status(500).json({ message: error.message || "Failed to fetch subordinates" });
    }
  });

  // Get full hierarchy tree - All authenticated users can view
  app.get("/api/hierarchy/tree", requireAuth, async (req, res) => {
    try {
      const hierarchyTree = await storage.getHierarchyTree();
      res.json(hierarchyTree);
    } catch (error: any) {
      console.error('Hierarchy tree error:', error);
      res.status(500).json({ message: error.message || "Failed to fetch hierarchy tree" });
    }
  });

  // Dashboard Routes - All authenticated users can view
  app.get("/api/dashboard/stats", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const employee = await storage.getUserProfile(userId);

      let role = null;
      if (employee?.roleId) {
        role = await storage.getUserRole(employee.roleId);
      }

      const allEmployees = await storage.getAllUserProfiles();
      const totalEmployees = allEmployees.length;

      // Get today's attendance
      const today = new Date().toISOString().split('T')[0];
      const allAttendance = await storage.getAllAttendance();
      const todayAttendance = allAttendance.filter(a =>
        a.checkInTime && a.checkInTime.toISOString().split('T')[0] === today
      );
      const presentToday = todayAttendance.length;

      // Get today's leaves
      const allLeaves = await storage.getAllLeaves();
      const todayLeaves = allLeaves.filter(leave => {
        if (leave.status !== "Approved") return false;
        const leaveStart = new Date(leave.fromDate);
        const leaveEnd = new Date(leave.toDate);
        const todayDate = new Date(today);
        return todayDate >= leaveStart && todayDate <= leaveEnd;
      });
      const onLeave = todayLeaves.length;

      // Get pending approvals for managers
      let pendingApprovals = 0;
      let pendingReimbursements = 0;
      let pendingRegularizations = 0;
      let myLeaveBalance = 0;
      let myReimbursements = 0;
      let myAttendance = 0;

      if (role && (role.accessLevel === 'Manager' || role.accessLevel === 'Admin')) {
        const pendingLeaves = allLeaves.filter(leave => leave.status === "Open");
        pendingApprovals = pendingLeaves.length;

        const allReimbursements = await storage.getAllReimbursements();
        const pendingReimb = allReimbursements.filter(r => r.status === "Open");
        pendingReimbursements = pendingReimb.length;

        const pendingAtt = allAttendance.filter(a =>
          a.status === "Pending" && a.checkInTime === null
        );
        pendingRegularizations = pendingAtt.length;
      }

      // Employee-specific stats
      const currentYear = new Date().getFullYear();
      const leaveLedgers = await storage.getLeaveLedgerByUser(userId, currentYear);
      myLeaveBalance = leaveLedgers.reduce((sum, ledger) => {
        const total = parseFloat(ledger.totalLeaves || "0");
        const used = parseFloat(ledger.usedLeaves || "0");
        return sum + (total - used);
      }, 0);

      // My reimbursements (pending)
      const allReimbursements = await storage.getAllReimbursements();
      myReimbursements = allReimbursements.filter(r =>
        r.userId === userId && r.status === "Open"
      ).length;

      // My attendance this month
      const currentMonth = new Date().getMonth();
      const currentMonthYear = new Date().getFullYear();
      myAttendance = allAttendance.filter(a => {
        if (a.userId !== userId || !a.checkInTime) return false;
        const attDate = new Date(a.checkInTime);
        return attDate.getMonth() === currentMonth && attDate.getFullYear() === currentMonthYear;
      }).length;

      res.json({
        totalEmployees,
        presentToday,
        onLeave,
        pendingApprovals,
        pendingReimbursements,
        pendingRegularizations,
        myLeaveBalance,
        myReimbursements,
        myAttendance,
      });
    } catch (error: any) {
      console.error('Failed to fetch dashboard stats:', error);
      res.status(500).json({ message: error.message || "Failed to fetch dashboard stats" });
    }
  });

  // Attendance Routes
  app.get("/api/attendance", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const fromDate = req.query.fromDate as string | undefined;
      const toDate = req.query.toDate as string | undefined;

      const attendance = await storage.getAttendanceByUser(userId, fromDate, toDate);
      res.json(attendance);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch attendance" });
    }
  });

  app.get("/api/attendance/all", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const allAttendance = await storage.getAllAttendance();
      res.json(allAttendance);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch all attendance records" });
    }
  });

  app.get("/api/attendance/today-status", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const todayStatus = await storage.getTodayAttendance(userId);
      res.json(todayStatus || null);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch today's status" });
    }
  });

  app.post("/api/attendance/check-in", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const today = new Date().toISOString().split('T')[0];
      const todayDate = new Date();
      const dayOfWeek = todayDate.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      // Warn if checking in on weekend (allow but notify for Comp Off tracking)
      if (isWeekend) {
        console.log(`User ${userId} checking in on weekend (${dayOfWeek === 0 ? 'Sunday' : 'Saturday'}). This may qualify for Comp Off.`);
      }

      // Check if there's an approved leave for today
      const allLeaves = await storage.getLeavesByUser(userId);
      const approvedLeave = allLeaves.find(leave => {
        if (leave.status !== 'Approved') return false;
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const checkDate = new Date(today);
        return checkDate >= fromDate && checkDate <= toDate;
      });

      if (approvedLeave) {
        return res.status(400).json({
          message: "Cannot check-in. You have an approved leave for today."
        });
      }

      const attendance = await storage.checkIn(userId);
      res.status(201).json(attendance);
    } catch (error: any) {
      res.status(400).json({ message: error.message || "Check-in failed" });
    }
  });

  app.post("/api/attendance/check-out", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const attendance = await storage.checkOut(userId);
      if (!attendance) {
        return res.status(400).json({ message: "No check-in found for today" });
      }
      res.json(attendance);
    } catch (error) {
      res.status(500).json({ message: "Check-out failed" });
    }
  });

  app.post("/api/attendance/manual", requireAuth, async (req, res) => {
    try {
      const currentUserId = req.session.userId!;
      let userRole = req.session.userRole;
      const { userId: targetUserId, attendanceDate, status, checkIn, checkOut } = req.body;

      // Check if the date is a weekend (Saturday or Sunday)
      const dateObj = new Date(attendanceDate);
      const dayOfWeek = dateObj.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      // Prevent marking regular attendance on weekends unless it's for Comp Off calculation
      if (isWeekend && status !== 'On Leave') {
        return res.status(400).json({
          message: `Cannot mark attendance on weekends (Saturday/Sunday). ${attendanceDate} is a ${dayOfWeek === 0 ? 'Sunday' : 'Saturday'}. Weekends are non-working days.`
        });
      }

      // Fallback: fetch role from storage if not in session (for backward compatibility with existing sessions)
      if (!userRole) {
        const user = await storage.getUserProfile(currentUserId);
        if (user?.roleId) {
          const role = await storage.getUserRole(user.roleId);
          if (role) {
            userRole = {
              accessLevel: role.accessLevel,
              roleName: role.roleName
            };
            // Update session for future requests
            req.session.userRole = userRole;
          }
        }
      }

      // Managers, HR, and Admins can create attendance for team members; employees only for themselves
      const canManageTeam = ['Admin', 'HR', 'Manager'].includes(userRole?.accessLevel || '');
      const effectiveUserId = (canManageTeam && targetUserId) ? targetUserId : currentUserId;

      // Check if there's an approved leave for this date
      const allLeaves = await storage.getLeavesByUser(effectiveUserId);
      const approvedLeave = allLeaves.find(leave => {
        if (leave.status !== 'Approved') return false;
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const attendDate = new Date(attendanceDate);
        return attendDate >= fromDate && attendDate <= toDate;
      });

      if (approvedLeave && status !== 'On Leave') {
        return res.status(400).json({
          message: "Cannot mark attendance as Present. Employee has an approved leave for this date."
        });
      }

      // Check if attendance already exists for this date
      const existingAttendance = await storage.getAttendanceByDate(effectiveUserId, attendanceDate);
      if (existingAttendance) {
        return res.status(400).json({
          message: "Attendance record already exists for this date. Please edit the existing record instead."
        });
      }

      // Convert time strings to proper Date objects or null
      let checkInDate = null;
      let checkOutDate = null;
      let totalDuration = null;
      let finalStatus = status;

      if (checkIn) {
        checkInDate = new Date(checkIn);
      }

      if (checkOut) {
        checkOutDate = new Date(checkOut);
      }

      // Calculate duration if both check in and check out are provided
      if (checkInDate && checkOutDate) {
        const durationMs = checkOutDate.getTime() - checkInDate.getTime();
        const durationHours = parseFloat((durationMs / (1000 * 60 * 60)).toFixed(2));
        totalDuration = durationHours.toFixed(2);

        // ALWAYS determine status based on hours worked, regardless of user selection
        if (durationHours >= 8) {
          finalStatus = 'Present';
        } else if (durationHours >= 4 && durationHours < 8) {
          finalStatus = 'Half Day';
        } else {
          finalStatus = 'Absent';
        }
      } else if ((checkInDate && !checkOutDate) || (!checkInDate && checkOutDate)) {
        // Single punch - mark as Absent
        finalStatus = 'Absent';
        totalDuration = '0';
      }

      const attendance = await storage.createAttendance({
        userId: effectiveUserId,
        attendanceDate,
        status: finalStatus,
        checkIn: checkInDate,
        checkOut: checkOutDate,
        totalDuration,
        earlySignIn: false,
        earlySignOut: false,
        lateSignIn: false,
        lateSignOut: false,
        regularizationRequested: false,
      });

      res.status(201).json(attendance);
    } catch (error: any) {
      console.error('Attendance creation error:', error);
      res.status(400).json({ message: error.message || "Failed to create attendance" });
    }
  });

  app.patch("/api/attendance/:id", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { id } = req.params;
      const { attendanceDate, status, checkIn, checkOut } = req.body;

      // Get the existing attendance record
      const existingAttendance = await storage.getAttendance(id);
      if (!existingAttendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      // Prevent editing if regularization is approved or rejected
      if (existingAttendance.regularizationRequested && 
          (existingAttendance.regularizationStatus === 'Approved' || 
           existingAttendance.regularizationStatus === 'Rejected')) {
        return res.status(403).json({ 
          message: "Attendance regularization cannot be modified after approval or rejection." 
        });
      }

      // Check the date being updated (use new date if provided, otherwise use existing)
      const dateToCheck = attendanceDate || existingAttendance.attendanceDate;

      // Check if the date is a weekend (Saturday or Sunday)
      const dateObj = new Date(dateToCheck);
      const dayOfWeek = dateObj.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      // Prevent updating to regular attendance on weekends unless it's for leave
      if (isWeekend && status && status !== 'On Leave') {
        return res.status(400).json({
          message: `Cannot mark attendance as ${status} on weekends. ${dateToCheck} is a ${dayOfWeek === 0 ? 'Sunday' : 'Saturday'}. Weekends are non-working days.`
        });
      }

      // Check if there's an approved leave for this date
      const allLeaves = await storage.getLeavesByUser(userId);
      const approvedLeave = allLeaves.find(leave => {
        if (leave.status !== 'Approved') return false;
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const attendDate = new Date(dateToCheck);
        return attendDate >= fromDate && attendDate <= toDate;
      });

      // If there's an approved leave and user is trying to change status to something other than "On Leave"
      if (approvedLeave && status && status !== 'On Leave') {
        return res.status(400).json({
          message: "Cannot mark attendance as Present. You have an approved leave for this date."
        });
      }

      // Convert time strings to proper Date objects or null
      let checkInDate = undefined;
      let checkOutDate = undefined;
      let totalDuration = null;
      let finalStatus = status;

      if (checkIn !== undefined) {
        checkInDate = checkIn ? new Date(checkIn) : null;
      }

      if (checkOut !== undefined) {
        checkOutDate = checkOut ? new Date(checkOut) : null;
      }

      // Get existing attendance to check current check-in/out times
      const currentCheckIn = checkInDate !== undefined ? checkInDate : existingAttendance.checkIn;
      const currentCheckOut = checkOutDate !== undefined ? checkOutDate : existingAttendance.checkOut;

      // Calculate duration if both check in and check out are available
      if (currentCheckIn && currentCheckOut) {
        const durationMs = new Date(currentCheckOut).getTime() - new Date(currentCheckIn).getTime();
        const durationHours = parseFloat((durationMs / (1000 * 60 * 60)).toFixed(2));
        totalDuration = durationHours.toFixed(2);

        console.log('Attendance update - duration calculation:', {
          attendanceId: id,
          checkIn: currentCheckIn,
          checkOut: currentCheckOut,
          durationHours,
          userSelectedStatus: status
        });

        // ALWAYS determine status based on hours worked, regardless of what user selected
        // Don't check "if (status === 'Present')" - apply logic unconditionally
        if (durationHours >= 8) {
          finalStatus = 'Present';
        } else if (durationHours >= 4 && durationHours < 8) {
          finalStatus = 'Half Day';
        } else {
          finalStatus = 'Absent';
        }

        console.log('Attendance update - final status:', finalStatus);
      } else if ((currentCheckIn && !currentCheckOut) || (!currentCheckIn && currentCheckOut)) {
        // Single punch - mark as Absent
        finalStatus = 'Absent';
        totalDuration = '0';
      }

      const updates: any = {};
      if (attendanceDate) updates.attendanceDate = attendanceDate;
      if (finalStatus) updates.status = finalStatus;
      if (checkInDate !== undefined) updates.checkIn = checkInDate;
      if (checkOutDate !== undefined) updates.checkOut = checkOutDate;
      if (totalDuration !== null) updates.totalDuration = totalDuration;

      const attendance = await storage.updateAttendance(id, updates);
      if (!attendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      // Calculate Comp Off if attendance has both check-in and check-out
      if (attendance.checkIn && attendance.checkOut) {
        try {
          const { CompOffCalculator } = await import('./compoff-calculator');
          await CompOffCalculator.calculateCompOff(id);
        } catch (compOffError) {
          console.error('Comp Off calculation error:', compOffError);
          // Don't fail the attendance update if comp off calculation fails
        }
      }

      res.json(attendance);
    } catch (error: any) {
      console.error('Attendance update error:', error);
      res.status(400).json({ message: error.message || "Failed to update attendance" });
    }
  });

  app.delete("/api/attendance/:id", requireAuth, async (req, res) => {
    try {
      const currentUserId = req.session.userId!;
      const userRole = req.session.userRole;
      const { id } = req.params;

      // Get the attendance record
      const attendance = await storage.getAttendance(id);
      if (!attendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      // Prevent deleting if regularization is approved or rejected
      if (attendance.regularizationRequested && 
          (attendance.regularizationStatus === 'Approved' || 
           attendance.regularizationStatus === 'Rejected')) {
        return res.status(403).json({ 
          message: "Attendance regularization cannot be modified after approval or rejection." 
        });
      }

      // Managers, HR, and Admins can delete team attendance; employees can only delete their own
      const canDelete = attendance.userId === currentUserId ||
                       ['Admin', 'HR', 'Manager'].includes(userRole?.accessLevel || '');

      if (!canDelete) {
        return res.status(403).json({ message: "Access denied" });
      }

      // Allow deletion of "On Leave" records without restriction
      // This allows employees to delete attendance created by approved leaves
      if (attendance.status === 'On Leave') {
        const deleted = await storage.deleteAttendance(id);
        if (!deleted) {
          return res.status(500).json({ message: "Failed to delete attendance record" });
        }
        res.status(204).send();
        return;
      }

      // For other statuses, check if there's an approved leave for this date
      const allLeaves = await storage.getLeavesByUser(attendance.userId);
      const approvedLeave = allLeaves.find(leave => {
        if (leave.status !== 'Approved') return false;
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const attendDate = new Date(attendance.attendanceDate);
        return attendDate >= fromDate && attendDate <= toDate;
      });

      if (approvedLeave) {
        return res.status(400).json({
          message: "Cannot delete this attendance record. You have an approved leave for this date. Please reject or cancel the leave first."
        });
      }

      // Delete the attendance record
      const deleted = await storage.deleteAttendance(id);

      if (!deleted) {
        return res.status(500).json({ message: "Failed to delete attendance record" });
      }

      res.status(204).send();
    } catch (error: any) {
      console.error('Attendance deletion error:', error);
      res.status(400).json({ message: error.message || "Failed to delete attendance" });
    }
  });

  app.post("/api/attendance/:id/regularize", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { id } = req.params;
      const { reason, checkIn, checkOut } = req.body;

      if (!reason) {
        return res.status(400).json({ message: "Reason is required" });
      }

      // Get the attendance record to find the employee
      const attendanceRecord = await storage.getAttendance(id);
      if (!attendanceRecord) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      // Ensure user can only regularize their own attendance
      if (attendanceRecord.userId !== userId) {
        return res.status(403).json({ message: "You can only regularize your own attendance" });
      }

      // Prevent resubmitting if regularization is already approved or rejected
      if (attendanceRecord.regularizationRequested && 
          (attendanceRecord.regularizationStatus === 'Approved' || 
           attendanceRecord.regularizationStatus === 'Rejected')) {
        return res.status(403).json({ 
          message: "Attendance regularization cannot be modified after approval or rejection." 
        });
      }

      // Get employee details to find their manager
      const employee = await storage.getUserProfile(attendanceRecord.userId);
      if (!employee) {
        return res.status(404).json({ message: "Employee not found" });
      }

      console.log('Attendance regularization request:', {
        attendanceId: id,
        employeeId: employee.id,
        employeeName: `${employee.firstName} ${employee.lastName}`,
        employeeManagerId: employee.managerId,
        employeeRoleId: employee.roleId,
        employeeDepartmentId: employee.departmentId
      });

      // Determine the approver (manager)
      let approverId = null;
      let approver = null;

      if (employee.roleId) {
        const employeeRole = await storage.getUserRole(employee.roleId);

        console.log('Employee role:', {
          roleId: employee.roleId,
          roleName: employeeRole?.roleName,
          accessLevel: employeeRole?.accessLevel,
          level: employeeRole?.level
        });

        // If Manager or Project Management, find Super Admin
        if (employeeRole && (employeeRole.accessLevel === 'Manager' || employeeRole.level === 2)) {
          const allEmployees = await storage.getAllUserProfiles();

          for (const emp of allEmployees) {
            if (emp.roleId && emp.id !== attendanceRecord.userId) {
              const role = await storage.getUserRole(emp.roleId);
              if (role && role.level === 1 && role.accessLevel === 'Admin') {
                approverId = emp.id;
                approver = emp;
                console.log('Found Super Admin approver:', {
                  approverId: emp.id,
                  approverName: `${emp.firstName} ${emp.lastName}`
                });
                break;
              }
            }
          }
        } else {
          // For regular employees, FIRST use their assigned direct manager
          if (employee.managerId) {
            approverId = employee.managerId;
            approver = await storage.getUserProfile(employee.managerId);
            console.log('Using assigned direct manager:', {
              managerId: approverId,
              managerName: approver ? `${approver.firstName} ${approver.lastName}` : 'Unknown'
            });
          }

          // If no direct manager assigned, find a manager in the same department
          if (!approverId && employee.departmentId) {
            const allEmployees = await storage.getAllUserProfiles();
            for (const emp of allEmployees) {
              if (emp.roleId && emp.id !== attendanceRecord.userId && emp.departmentId === employee.departmentId) {
                const role = await storage.getUserRole(emp.roleId);
                if (role && role.accessLevel === 'Manager') {
                  approverId = emp.id;
                  approver = emp;
                  console.log('Found department manager approver:', {
                    approverId: emp.id,
                    approverName: `${emp.firstName} ${emp.lastName}`
                  });
                  break;
                }
              }
            }
          }

          // If still no approver, find a Super Admin
          if (!approverId) {
            const allEmployees = await storage.getAllUserProfiles();
            for (const emp of allEmployees) {
              if (emp.roleId && emp.id !== attendanceRecord.userId) {
                const role = await storage.getUserRole(emp.roleId);
                if (role && role.level === 1 && role.accessLevel === 'Admin') {
                  approverId = emp.id;
                  approver = emp;
                  console.log('Fallback to Super Admin approver:', {
                    approverId: emp.id,
                    approverName: `${emp.firstName} ${emp.lastName}`
                  });
                  break;
                }
              }
            }
          }
        }
      }

      if (!approverId) {
        return res.status(400).json({ 
          message: "No manager found to approve this request. Please contact HR to assign a reporting manager." 
        });
      }

      console.log('Final approver assignment:', {
        approverId,
        approverName: approver ? `${approver.firstName} ${approver.lastName}` : 'None',
        attendanceId: id
      });

      const updates: any = {
        regularizationRequested: true,
        regularizationReason: reason,
        regularizationStatus: 'Pending',
        regularizationApprovedBy: approverId,
      };

      // Add check-in and check-out times if provided
      if (checkIn !== undefined) {
        updates.checkIn = checkIn ? new Date(checkIn) : null;
      }
      if (checkOut !== undefined) {
        updates.checkOut = checkOut ? new Date(checkOut) : null;
      }

      // Calculate duration if both times are provided
      if (checkIn && checkOut) {
        const checkInDate = new Date(checkIn);
        const checkOutDate = new Date(checkOut);
        const durationMs = checkOutDate.getTime() - checkInDate.getTime();
        const durationHours = parseFloat((durationMs / (1000 * 60 * 60)).toFixed(2));
        updates.totalDuration = durationHours.toFixed(2);

        // Determine status based on hours worked
        if (durationHours >= 8) {
          updates.status = 'Present';
        } else if (durationHours >= 4 && durationHours < 8) {
          updates.status = 'Half Day';
        } else {
          updates.status = 'Absent';
        }
      }

      const attendance = await storage.updateAttendance(id, updates);

      if (!attendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      console.log('Attendance regularization updated successfully:', {
        attendanceId: attendance.id,
        userId: attendance.userId,
        regularizationStatus: attendance.regularizationStatus,
        regularizationApprovedBy: attendance.regularizationApprovedBy,
        regularizationRequested: attendance.regularizationRequested
      });

      // Send email notification to the assigned manager
      try {
        if (employee && approver && approver.email) {
          await emailService.sendAttendanceRegularizationNotification(
            `${employee.firstName} ${employee.lastName}`,
            approver.email,
            attendance.attendanceDate,
            reason
          );
          console.log('Regularization notification email sent to:', approver.email);
        }
      } catch (emailError) {
        console.error('Failed to send regularization notification email:', emailError);
        // Continue even if email fails
      }

      res.json(attendance);
    } catch (error: any) {
      console.error('Regularization request error:', error);
      res.status(400).json({ message: error.message || "Failed to request regularization" });
    }
  });

  app.patch("/api/attendance/:id/regularize/approve", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const approverId = req.session.userId!;
      const { id } = req.params;
      const { comments } = req.body;

      const attendance = await storage.updateAttendance(id, {
        regularizationStatus: 'Approved',
        regularizationApprovedBy: approverId,
        regularizationApprovedAt: new Date(),
      });

      if (!attendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      res.json(attendance);
    } catch (error: any) {
      console.error('Regularization approval error:', error);
      res.status(400).json({ message: error.message || "Failed to approve regularization" });
    }
  });

  app.patch("/api/attendance/:id/regularize/reject", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const approverId = req.session.userId!;
      const { id } = req.params;
      const { comments } = req.body;

      if (!comments) {
        return res.status(400).json({ message: "Comments are required for rejection" });
      }

      const attendance = await storage.updateAttendance(id, {
        regularizationStatus: 'Rejected',
        regularizationApprovedBy: approverId,
        regularizationApprovedAt: new Date(),
      });

      if (!attendance) {
        return res.status(404).json({ message: "Attendance record not found" });
      }

      res.json(attendance);
    } catch (error: any) {
      console.error('Regularization rejection error:', error);
      res.status(400).json({ message: error.message || "Failed to reject regularization" });
    }
  });

  // Leave Routes
  app.get("/api/leaves", async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const currentUser = await storage.getUserProfile(userId);
      if (!currentUser) {
        return res.status(404).json({ message: "User not found" });
      }

      let userRole = req.session.userRole;
      let currentUserRoleLevel = null;

      // Fallback: fetch role from storage if not in session
      if (!userRole && currentUser.roleId) {
        const role = await storage.getUserRole(currentUser.roleId);
        if (role) {
          userRole = {
            accessLevel: role.accessLevel,
            roleName: role.roleName
          };
          currentUserRoleLevel = role.level;
          req.session.userRole = userRole;
        }
      } else if (userRole && currentUser.roleId) {
        const role = await storage.getUserRole(currentUser.roleId);
        if (role) {
          currentUserRoleLevel = role.level;
        }
      }

      // Managers, HR, and Admins see all leaves from their team/department
      const canViewTeamLeaves = ['Admin', 'HR', 'Manager'].includes(userRole?.accessLevel || '');

      let leaves;
      if (canViewTeamLeaves) {
        // Get all leaves
        const allLeaves = await storage.getAllLeaves();
        const allEmployees = await storage.getAllUserProfiles();

        // Admin access level users see ALL leaves
        if (userRole?.accessLevel === 'Admin') {
          leaves = allLeaves;
        } else if (userRole?.accessLevel === 'HR') {
          // HR see all leaves
          leaves = allLeaves;
        } else if (userRole?.accessLevel === 'Manager') {
          // For managers, filter to show leaves from their department or assigned to them
          leaves = allLeaves.filter(leave => {
            // Include own leaves
            if (leave.userId === userId) {
              return true;
            }

            // Include leaves assigned to this manager
            if (leave.managerId === userId) {
              return true;
            }

            // Include leaves from employees in same department
            if (currentUser.departmentId) {
              const applicant = allEmployees.find(emp => emp.id === leave.userId);
              if (applicant?.departmentId === currentUser.departmentId) {
                return true;
              }
            }

            return false;
          });
        } else {
          // Fallback: show all leaves for elevated roles
          leaves = allLeaves;
        }
      } else {
        // Employees see only their own leaves
        leaves = await storage.getLeavesByUser(userId);
      }

      res.json(leaves);
    } catch (error) {
      console.error('Failed to fetch leaves:', error);
      res.status(500).json({ message: "Failed to fetch leaves" });
    }
  });

  app.get("/api/approvals/leaves", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const userId = req.session.userId!;
      const currentUser = await storage.getUserProfile(userId);

      console.log('User viewing approvals:', {
        userId: userId,
        userName: currentUser ? `${currentUser.firstName} ${currentUser.lastName}` : 'Unknown',
        departmentId: currentUser?.departmentId,
        roleId: currentUser?.roleId
      });

      if (!currentUser) {
        console.log('User profile not found');
        return res.json([]);
      }

      // Get current user's role level
      let currentUserRoleLevel = null;
      let currentUserAccessLevel = null;
      if (currentUser.roleId) {
        const role = await storage.getUserRole(currentUser.roleId);
        if (role) {
          currentUserRoleLevel = role.level;
          currentUserAccessLevel = role.accessLevel;
        }
      }

      // Get all leaves and employees
      const allLeaves = await storage.getAllLeaves();
      const allEmployees = await storage.getAllUserProfiles();

      console.log('Total leaves in system:', allLeaves.length);
      console.log('Total employees in system:', allEmployees.length);
      console.log('Current user level:', currentUserRoleLevel);
      console.log('Current user access level:', currentUserAccessLevel);

      // Filter leaves based on user's role level
      const pendingLeaves = allLeaves.filter(leave => {
        // Only show 'Open' status leaves
        if (leave.status !== 'Open') {
          return false;
        }

        // Never show user's own leave requests in approvals
        if (leave.userId === userId) {
          return false;
        }

        // Find the employee who applied for leave
        const applicant = allEmployees.find(emp => emp.id === leave.userId);

        if (!applicant) {
          console.log('Applicant not found for leave:', leave.id);
          return false;
        }

        // Show leaves that are assigned to this user
        const isAssignedToUser = leave.managerId === userId;

        // For Admin access level users, show all pending leaves (they can approve everything)
        if (currentUserAccessLevel === 'Admin') {
          console.log('Including leave for Admin approver:', {
            leaveId: leave.id,
            applicantName: `${applicant.firstName} ${applicant.lastName}`,
            assignedManagerId: leave.managerId,
            isAssignedToAdmin: isAssignedToUser
          });
          return true;
        }

        // For Level 1 users (who are not Admin access level), show leaves assigned to them
        if (currentUserRoleLevel === 1) {
          const shouldShow = isAssignedToUser;

          if (shouldShow) {
            console.log('Including leave for Level 1 approver:', {
              leaveId: leave.id,
              applicantName: `${applicant.firstName} ${applicant.lastName}`,
              reason: 'Assigned to this Level 1 user',
              assignedManagerId: leave.managerId
            });
          }

          return shouldShow;
        } else if (currentUserAccessLevel === 'Manager') {
          // For managers, filter to show leaves assigned to them or in same department (but not their own)
          const inSameDepartment = currentUser.departmentId && applicant.departmentId === currentUser.departmentId;
          const shouldShow = isAssignedToUser || inSameDepartment;

          if (shouldShow) {
            console.log('Including leave for Manager:', {
              leaveId: leave.id,
              applicantName: `${applicant.firstName} ${applicant.lastName}`,
              reason: isAssignedToUser ? 'Assigned to manager' : 'Same department',
              applicantDept: applicant.departmentId,
              managerDept: currentUser.departmentId,
              assignedManagerId: leave.managerId
            });
          }

          return shouldShow;
        }

        return false;
      });

      console.log('Pending leaves returned:', pendingLeaves.length);
      res.json(pendingLeaves);
    } catch (error) {
      console.error('Failed to fetch pending leaves:', error);
      res.status(500).json({ message: "Failed to fetch pending leaves" });
    }
  });

  app.get("/api/leave-balance", async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const balance = await storage.getLeaveLedgerByUser(userId);
      res.json(balance);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch leave balance" });
    }
  });

  app.post("/api/leaves", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { userId: _, ...leaveData } = req.body; // Remove userId from body

      // Get employee's role and department
      const employee = await storage.getUserProfile(userId);
      let managerId = null;

      console.log('Employee applying for leave:', {
        userId,
        departmentId: employee?.departmentId,
        directManagerId: employee?.managerId,
        roleId: employee?.roleId
      });

      // Get the employee's role to check their level and access
      let employeeRole = null;
      if (employee?.roleId) {
        employeeRole = await storage.getUserRole(employee.roleId);
        console.log('Employee role:', {
          roleName: employeeRole?.roleName,
          accessLevel: employeeRole?.accessLevel,
          level: employeeRole?.level
        });
      }

      // If employee is Manager or has Manager access level, assign to Super Admin (Level 1)
      if (employeeRole && (employeeRole.accessLevel === 'Manager' || employeeRole.level === 2)) {
        const allEmployees = await storage.getAllUserProfiles();

        // Find a Super Admin (Level 1) to approve the leave
        for (const emp of allEmployees) {
          if (emp.roleId && emp.id !== userId) {
            const role = await storage.getUserRole(emp.roleId);
            if (role && role.level === 1 && role.accessLevel === 'Admin') {
              managerId = emp.id;
              console.log('Found Super Admin approver for Manager/Project Management:', {
                managerId: emp.id,
                managerName: `${emp.firstName} ${emp.lastName}`,
                managerRole: role.roleName
              });
              break;
            }
          }
        }
      } else {
        // For regular employees, FIRST use their assigned direct manager
        if (employee?.managerId) {
          managerId = employee.managerId;
          const directManager = await storage.getUserProfile(employee.managerId);
          console.log('Using assigned direct manager:', {
            managerId: employee.managerId,
            managerName: directManager ? `${directManager.firstName} ${directManager.lastName}` : 'Unknown'
          });
        }

        // If no direct manager assigned, find a manager in the same department
        if (!managerId && employee?.departmentId) {
          const allEmployees = await storage.getAllUserProfiles();

          for (const emp of allEmployees) {
            if (emp.departmentId === employee.departmentId &&
                emp.roleId &&
                emp.id !== userId) {

              // Check if this employee has a Manager role
              const role = await storage.getUserRole(emp.roleId);
              if (role && role.accessLevel === 'Manager') {
                managerId = emp.id;
                console.log('Found department manager as fallback:', {
                  managerId: emp.id,
                  managerName: `${emp.firstName} ${emp.lastName}`,
                  department: emp.departmentId
                });
                break; // Found a manager in the same department
              }
            }
          }
        }

        // If still no manager, find a Super Admin as last resort
        if (!managerId) {
          const allEmployees = await storage.getAllUserProfiles();
          for (const emp of allEmployees) {
            if (emp.roleId && emp.id !== userId) {
              const role = await storage.getUserRole(emp.roleId);
              if (role && role.level === 1 && role.accessLevel === 'Admin') {
                managerId = emp.id;
                console.log('Fallback to Super Admin for leave approval:', {
                  managerId: emp.id,
                  managerName: `${emp.firstName} ${emp.lastName}`
                });
                break;
              }
            }
          }
        }
      }

      if (!managerId) {
        console.log('No manager found for leave approval');
      }

      // Check if employee has already marked attendance as Present for any day in the leave period
      const fromDate = new Date(leaveData.fromDate);
      const toDate = new Date(leaveData.toDate);
      const presentDates: string[] = [];

      for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
        const dateStr = date.toISOString().split('T')[0];
        const existingAttendance = await storage.getAttendanceByDate(userId, dateStr);

        if (existingAttendance && existingAttendance.status === 'Present') {
          presentDates.push(dateStr);
        }
      }

      if (presentDates.length > 0) {
        return res.status(400).json({
          message: `Cannot apply for leave. You have already marked attendance as Present for the following dates: ${presentDates.join(', ')}. Please remove those attendance records first.`
        });
      }

      // Check if the leave dates overlap with any holidays
      const allHolidays = await storage.getAllHolidays();
      const conflictingHolidays: string[] = [];

      for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
        const dateStr = date.toISOString().split('T')[0];

        // Check if this date falls within any holiday period
        for (const holiday of allHolidays) {
          const holidayFrom = new Date(holiday.fromDate);
          const holidayTo = new Date(holiday.toDate);
          const checkDate = new Date(dateStr);

          if (checkDate >= holidayFrom && checkDate <= holidayTo) {
            conflictingHolidays.push(`${dateStr} (${holiday.name})`);
            break; // No need to check other holidays for this date
          }
        }
      }

      if (conflictingHolidays.length > 0) {
        return res.status(400).json({
          message: `Cannot apply for leave on holidays. The following dates are holidays: ${conflictingHolidays.join(', ')}. Please exclude these dates from your leave application.`
        });
      }

      // Calculate requested leave days using UTC dates to avoid timezone issues
      const fromUTC = new Date(leaveData.fromDate + 'T00:00:00Z');
      const toUTC = new Date(leaveData.toDate + 'T00:00:00Z');
      const daysDiff = Math.floor((toUTC.getTime() - fromUTC.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      const requestedDays = leaveData.halfDay ? 0.5 : daysDiff;

      // Determine the year of the leave application
      const leaveYear = fromUTC.getFullYear();
      const currentYear = new Date().getFullYear();

      console.log('Leave days calculation:', {
        fromDate: leaveData.fromDate,
        toDate: leaveData.toDate,
        leaveYear,
        currentYear,
        daysDiff,
        requestedDays,
        halfDay: leaveData.halfDay
      });

      // Check if trying to apply for future year leave
      if (leaveYear > currentYear) {
        // Check if employee has leaves available for current year
        const leaveLedger = await storage.getLeaveLedgerByUser(userId);
        const currentYearLedger = leaveLedger.find(
          l => l.leaveTypeId === leaveData.leaveTypeId && l.year === currentYear
        );

        if (currentYearLedger) {
          const totalLeaves = parseFloat(currentYearLedger.totalLeaves || '0');
          const usedLeaves = parseFloat(currentYearLedger.usedLeaves || '0');
          const availableLeaves = totalLeaves - usedLeaves;

          if (availableLeaves > 0) {
            return res.status(400).json({
              message: `Cannot apply for leave in ${leaveYear}. You still have ${availableLeaves} days available in ${currentYear}. Please use your current year leaves first.`
            });
          }
        }
      }

      // Check leave balance for the year being applied
      const leaveLedger = await storage.getLeaveLedgerByUser(userId);
      const yearLedger = leaveLedger.find(
        l => l.leaveTypeId === leaveData.leaveTypeId && l.year === leaveYear
      );

      let isLOP = false;
      let lopMessage = '';

      if (leaveYear === currentYear) {
        // For current year leaves
        if (yearLedger) {
          const totalLeaves = parseFloat(yearLedger.totalLeaves || '0');
          const usedLeaves = parseFloat(yearLedger.usedLeaves || '0');
          const availableLeaves = totalLeaves - usedLeaves;

          console.log('Leave balance check:', {
            userId,
            leaveTypeId: leaveData.leaveTypeId,
            year: leaveYear,
            totalLeaves,
            usedLeaves,
            availableLeaves,
            requestedDays
          });

          if (availableLeaves <= 0 || totalLeaves === 0) {
            // No leaves available - mark as LOP
            isLOP = true;
            lopMessage = `You have no leave balance for ${currentYear}. This will be marked as Loss of Pay (LOP).`;
          } else if (requestedDays > availableLeaves) {
            return res.status(400).json({
              message: `Insufficient leave balance. You have ${availableLeaves} days available but requested ${requestedDays} days.`
            });
          }
        } else {
          // No leave allocation for current year - mark as LOP
          isLOP = true;
          lopMessage = `You have no leave allocation for ${currentYear}. This will be marked as Loss of Pay (LOP).`;
        }
      } else if (leaveYear > currentYear) {
        // For future year leaves
        if (!yearLedger) {
          return res.status(400).json({
            message: `No leave allocation found for ${leaveYear}. Please contact HR to allocate leaves for the upcoming year.`
          });
        }

        const totalLeaves = parseFloat(yearLedger.totalLeaves || '0');
        const usedLeaves = parseFloat(yearLedger.usedLeaves || '0');
        const availableLeaves = totalLeaves - usedLeaves;

        if (requestedDays > availableLeaves) {
          return res.status(400).json({
            message: `Insufficient leave balance for ${leaveYear}. You have ${availableLeaves} days available but requested ${requestedDays} days.`
          });
        }
      }

      const validated = insertLeaveSchema.parse({
        ...leaveData,
        userId, // Use authenticated user's ID
        managerId, // Set manager from department or direct manager
        status: isLOP ? 'LOP' : 'Open', // Mark as LOP if no leaves available
      });
      const leave = await storage.createLeave(validated);

      console.log('Leave created:', {
        leaveId: leave.id,
        userId: leave.userId,
        managerId: leave.managerId,
        status: leave.status,
        isLOP
      });

      // Send email notification to manager
      try {
        const manager = leave.managerId ? await storage.getUserProfile(leave.managerId) : null;
        const leaveType = await storage.getAllLeaveTypes();
        const leaveTypeName = leaveType.find(lt => lt.id === leave.leaveTypeId)?.name || 'Leave';

        if (employee && manager && manager.email) {
          await emailService.sendLeaveApplicationNotification(
            `${employee.firstName} ${employee.lastName}`,
            manager.email,
            leaveTypeName,
            leave.fromDate,
            leave.toDate,
            leave.reason || 'No reason provided'
          );
        }
      } catch (emailError) {
        console.error('Failed to send leave application email:', emailError);
        // Continue even if email fails
      }

      // Return success with LOP message if applicable
      const response = isLOP 
        ? { ...leave, lopWarning: lopMessage }
        : leave;

      res.status(201).json(response);
    } catch (error) {
      console.error('Leave creation error:', error);
      res.status(400).json({ message: "Failed to apply for leave" });
    }
  });

  // Updated PUT /api/leaves/:id route to handle attendance synchronization
  app.put("/api/leaves/:id", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { id } = req.params;
      const updateData = req.body;

      // Fetch leave details before update to compare status changes
      const existingLeave = await storage.getLeave(id);
      if (!existingLeave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      const leave = await storage.updateLeave(id, updateData);
      if (!leave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      // If leave status changed to 'Approved' and it wasn't already approved
      if (updateData.status === 'Approved' && existingLeave.status !== 'Approved') {
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);

        // Update leave ledger - deduct used leaves
        try {
          // Use UTC parsing for consistent calculation
          const fromUTC = new Date(leave.fromDate + 'T00:00:00Z');
          const toUTC = new Date(leave.toDate + 'T00:00:00Z');
          const daysDiff = Math.floor((toUTC.getTime() - fromUTC.getTime()) / (1000 * 60 * 60 * 24)) + 1;
          const leaveDays = leave.halfDay ? 0.5 : daysDiff;

          console.log('Leave status changed to Approved - updating ledger:', {
            userId: leave.userId,
            leaveTypeId: leave.leaveTypeId,
            fromDate: leave.fromDate,
            toDate: leave.toDate,
            daysDiff,
            leaveDays,
            halfDay: leave.halfDay
          });

          await storage.updateLeaveLedgerUsage(
            leave.userId,
            leave.leaveTypeId,
            new Date().getFullYear(),
            leaveDays
          );
        } catch (ledgerError) {
          console.error('Failed to update leave ledger:', ledgerError);
        }

        // Create attendance records for each day in the leave period
        const currentDate = new Date(fromDate);
        while (currentDate <= toDate) {
          const dateStr = currentDate.toISOString().split('T')[0];

          // Check if attendance already exists for this date
          const existingAttendance = await storage.getAttendanceByDate(leave.userId, dateStr);

          if (!existingAttendance) {
            // Create "On Leave" attendance record
            await storage.createAttendance({
              userId: leave.userId,
              attendanceDate: dateStr,
              status: 'On Leave',
              leaveTypeId: leave.leaveTypeId, // Associate with leave type
              companyId: leave.companyId || null, // Include companyId if available
              checkIn: null,
              checkOut: null,
              totalDuration: null, // Leave duration blank for "On Leave" status
              earlySignIn: false,
              earlySignOut: false,
              lateSignIn: false,
              lateSignOut: false,
              regularizationRequested: false,
              shiftTiming: null,
              regularizationReason: null,
              regularizationStatus: null,
              regularizationApprovedBy: null,
              regularizationApprovedAt: null,
            });
          } else if (existingAttendance.status === 'Present') {
            // Update existing "Present" record to "On Leave"
            await storage.updateAttendance(existingAttendance.id, {
              status: 'On Leave',
              leaveTypeId: leave.leaveTypeId, // Associate with leave type
              totalDuration: null, // Leave duration blank for "On Leave" status
            });
          }
          // Move to the next day
          currentDate.setDate(currentDate.getDate() + 1);
        }
      } else if (updateData.status === 'Rejected' && existingLeave.status === 'Approved') {
        // If previously approved leave is now rejected, reverse the leave ledger
        try {
          const fromUTC = new Date(leave.fromDate + 'T00:00:00Z');
          const toUTC = new Date(leave.toDate + 'T00:00:00Z');
          const daysDiff = Math.floor((toUTC.getTime() - fromUTC.getTime()) / (1000 * 60 * 60 * 24)) + 1;
          const leaveDays = leave.halfDay ? 0.5 : daysDiff;

          await storage.updateLeaveLedgerUsage(
            leave.userId,
            leave.leaveTypeId,
            new Date().getFullYear(),
            -leaveDays // Negative to add back the leaves
          );
        } catch (ledgerError) {
          console.error('Failed to reverse leave ledger:', ledgerError);
        }

        // Remove any "On Leave" attendance records for the period
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const currentDate = new Date(fromDate);

        while (currentDate <= toDate) {
          const dateStr = currentDate.toISOString().split('T')[0];
          const existingAttendance = await storage.getAttendanceByDate(leave.userId, dateStr);

          if (existingAttendance && existingAttendance.status === 'On Leave') {
            // If it was an "On Leave" record, delete it
            await storage.deleteAttendance(existingAttendance.id);
          }
          currentDate.setDate(currentDate.getDate() + 1);
        }
      }

      // Send email notification to employee about the status change
      try {
        const employee = await storage.getUserProfile(leave.userId);
        const leaveTypes = await storage.getAllLeaveTypes();
        const leaveTypeName = leaveTypes.find(lt => lt.id === leave.leaveTypeId)?.name || 'Leave';

        if (employee && employee.email) {
          await emailService.sendLeaveApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            leaveTypeName,
            leave.fromDate,
            leave.toDate,
            updateData.status, // Use the new status
            updateData.managerComments || leave.managerComments // Use new comments if provided
          );
        }
      } catch (emailError) {
        console.error('Failed to send leave status update email:', emailError);
        // Continue even if email fails
      }

      res.json(leave);
    } catch (error: any) {
      console.error("Failed to update leave:", error);
      res.status(400).json({ message: error.message || "Failed to update leave" });
    }
  });

  app.patch("/api/leaves/:id/approve", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { comments } = req.body;
      const managerId = req.session.userId!;

      const leave = await storage.getLeave(id);
      if (!leave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      // Don't approve if already approved
      if (leave.status === 'Approved') {
        return res.status(400).json({ message: "Leave is already approved" });
      }

      // Check if there's any existing "Present" attendance for the leave period
      const fromDate = new Date(leave.fromDate);
      const toDate = new Date(leave.toDate);
      const conflictingDates: string[] = [];

      for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
        const attendanceDate = date.toISOString().split('T')[0];
        const existingAttendance = await storage.getAttendanceByDate(leave.userId, attendanceDate);

        if (existingAttendance && existingAttendance.status === 'Present') {
          conflictingDates.push(attendanceDate);
        }
      }

      if (conflictingDates.length > 0) {
        return res.status(400).json({
          message: `Cannot approve leave. Employee has already marked attendance as Present for the following dates: ${conflictingDates.join(', ')}. Please remove those attendance records first.`
        });
      }

      // Calculate leave days BEFORE approval using UTC to avoid timezone issues
      const fromUTC = new Date(leave.fromDate + 'T00:00:00Z');
      const toUTC = new Date(leave.toDate + 'T00:00:00Z');
      const daysDiff = Math.floor((toUTC.getTime() - fromUTC.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      const leaveDays = leave.halfDay ? 0.5 : daysDiff;

      console.log('Approving leave - calculated days:', {
        leaveId: id,
        userId: leave.userId,
        leaveTypeId: leave.leaveTypeId,
        fromDate: leave.fromDate,
        toDate: leave.toDate,
        daysDiff,
        leaveDays,
        halfDay: leave.halfDay
      });

      // Find the correct year's leave ledger to deduct from
      // Get all ledgers for this user and leave type
      const allLedgers = await storage.getLeaveLedgerByUser(leave.userId);
      const ledgersForType = allLedgers.filter(l => l.leaveTypeId === leave.leaveTypeId);
      
      // Find the first ledger with available balance
      let targetYear = new Date().getFullYear();
      let targetLedger = null;
      
      for (const ledger of ledgersForType) {
        const total = parseFloat(ledger.totalLeaves || '0');
        const used = parseFloat(ledger.usedLeaves || '0');
        const available = total - used;
        
        if (available >= leaveDays) {
          targetYear = ledger.year;
          targetLedger = ledger;
          break;
        }
      }
      
      // If no ledger with sufficient balance found, check if any ledger exists at all
      if (!targetLedger && ledgersForType.length > 0) {
        // Use the most recent year's ledger even if balance is insufficient
        targetLedger = ledgersForType.reduce((latest, current) => 
          current.year > latest.year ? current : latest
        );
        targetYear = targetLedger.year;
      }

      console.log('Target year for leave deduction:', {
        targetYear,
        leaveDays,
        hasLedger: !!targetLedger,
        ledgerBalance: targetLedger ? {
          total: targetLedger.totalLeaves,
          used: targetLedger.usedLeaves
        } : 'none'
      });

      // Update leave ledger FIRST - deduct used leaves from the correct year
      await storage.updateLeaveLedgerUsage(
        leave.userId,
        leave.leaveTypeId,
        targetYear,
        leaveDays
      );
      console.log('Leave ledger updated successfully');

      // Now approve the leave
      const approvedLeave = await storage.approveLeave(id, managerId, comments);
      if (!approvedLeave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      // Create attendance records for the leave period
      const leaveDateFrom = new Date(approvedLeave.fromDate);
      const leaveDateTo = new Date(approvedLeave.toDate);
      const currentDate = new Date(leaveDateFrom);

      while (currentDate <= leaveDateTo) {
        const attendanceDate = currentDate.toISOString().split('T')[0];

        // Check if attendance record already exists for this date
        const existingAttendance = await storage.getAttendanceByDate(approvedLeave.userId, attendanceDate);

        if (!existingAttendance) {
          // Create attendance record with "On Leave" status
          await storage.createAttendance({
            userId: approvedLeave.userId,
            attendanceDate,
            status: 'On Leave',
            checkIn: null,
            checkOut: null,
            totalDuration: null,
            earlySignIn: false,
            earlySignOut: false,
            lateSignIn: false,
            lateSignOut: false,
            regularizationRequested: false,
          });
        } else if (existingAttendance.status !== 'On Leave') {
          // Update existing attendance to "On Leave" only if not already marked
          await storage.updateAttendance(existingAttendance.id, {
            status: 'On Leave',
            totalDuration: null,
          });
        }

        // Move to next day
        currentDate.setDate(currentDate.getDate() + 1);
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(approvedLeave.userId);
        const leaveTypes = await storage.getAllLeaveTypes();
        const leaveTypeName = leaveTypes.find(lt => lt.id === approvedLeave.leaveTypeId)?.name || 'Leave';

        if (employee && employee.email) {
          await emailService.sendLeaveApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            leaveTypeName,
            approvedLeave.fromDate,
            approvedLeave.toDate,
            'Approved',
            comments
          );
        }
      } catch (emailError) {
        console.error('Failed to send leave approval email:', emailError);
        // Continue even if email fails
      }

      // Verify ledger was updated correctly
      const updatedLedger = await storage.getLeaveLedgerByUserAndType(
        approvedLeave.userId,
        approvedLeave.leaveTypeId,
        new Date().getFullYear()
      );
      console.log('Leave approved - ledger after update:', {
        userId: approvedLeave.userId,
        leaveTypeId: approvedLeave.leaveTypeId,
        ledger: updatedLedger
      });

      res.json(approvedLeave);
    } catch (error) {
      console.error('Failed to approve leave:', error);
      res.status(500).json({ message: "Failed to approve leave" });
    }
  });

  app.patch("/api/leaves/:id/reject", allowRoles('Manager', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { comments } = req.body;
      const managerId = req.session.userId!;

      if (!comments) {
        return res.status(400).json({ message: "Comments are required for rejection" });
      }

      // Get the leave before rejection to check if it was previously approved
      const existingLeave = await storage.getLeave(id);
      if (!existingLeave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      const wasApproved = existingLeave.status === 'Approved';

      const leave = await storage.rejectLeave(id, managerId, comments);
      if (!leave) {
        return res.status(404).json({ message: "Leave not found" });
      }

      // If the leave was previously approved, restore the leave quota
      if (wasApproved) {
        try {
          // Use UTC parsing for consistent calculation
          const fromUTC = new Date(leave.fromDate + 'T00:00:00Z');
          const toUTC = new Date(leave.toDate + 'T00:00:00Z');
          const daysDiff = Math.floor((toUTC.getTime() - fromUTC.getTime()) / (1000 * 60 * 60 * 24)) + 1;
          const leaveDays = leave.halfDay ? 0.5 : daysDiff;

          console.log('Restoring leave quota after rejection:', {
            userId: leave.userId,
            leaveTypeId: leave.leaveTypeId,
            leaveDays
          });

          // Negative days to add back the leaves
          await storage.updateLeaveLedgerUsage(
            leave.userId,
            leave.leaveTypeId,
            new Date().getFullYear(),
            -leaveDays
          );
        } catch (ledgerError) {
          console.error('Failed to restore leave ledger:', ledgerError);
        }

        // Remove any "On Leave" attendance records for the period
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        const currentDate = new Date(fromDate);

        while (currentDate <= toDate) {
          const dateStr = currentDate.toISOString().split('T')[0];
          const existingAttendance = await storage.getAttendanceByDate(leave.userId, dateStr);

          if (existingAttendance && existingAttendance.status === 'On Leave') {
            await storage.deleteAttendance(existingAttendance.id);
          }
          currentDate.setDate(currentDate.getDate() + 1);
        }
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(leave.userId);
        const leaveTypes = await storage.getAllLeaveTypes();
        const leaveTypeName = leaveTypes.find(lt => lt.id === leave.leaveTypeId)?.name || 'Leave';

        if (employee && employee.email) {
          await emailService.sendLeaveApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            leaveTypeName,
            leave.fromDate,
            leave.toDate,
            'Rejected',
            comments
          );
        }
      } catch (emailError) {
        console.error('Failed to send leave rejection email:', emailError);
        // Continue even if email fails
      }

      res.json(leave);
    } catch (error) {
      console.error('Failed to reject leave:', error);
      res.status(500).json({ message: "Failed to reject leave" });
    }
  });

  // Leave Type Routes - All authenticated users can view
  app.get("/api/leave-types", requireAuth, async (req, res) => {
    try {
      const types = await storage.getAllLeaveTypes();
      res.json(types);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch leave types" });
    }
  });

  // Helper function to calculate public holidays for an employee based on DOJ
  async function calculatePublicHolidaysForEmployee(employeeId: string, joiningDate: string, year: number) {
    const allHolidays = await storage.getAllHolidays();
    const yearHolidays = allHolidays.filter(h => {
      const holidayYear = new Date(h.fromDate).getFullYear();
      return holidayYear === year;
    });

    // Parse joining date at midnight UTC to avoid timezone issues
    const employeeJoinDate = new Date(joiningDate + 'T00:00:00Z');
    let publicHolidayDays = 0;

    console.log(`Calculating public holidays for employee ${employeeId}:`, {
      joiningDate,
      year,
      totalHolidaysInYear: yearHolidays.length
    });

    // Count only holidays on or after the joining date
    for (const holiday of yearHolidays) {
      // Parse holiday date at midnight UTC
      const holidayFromDate = new Date(holiday.fromDate + 'T00:00:00Z');
      
      console.log(`Checking holiday: ${holiday.name}`, {
        holidayDate: holiday.fromDate,
        holidayFromDate: holidayFromDate.toISOString(),
        employeeJoinDate: employeeJoinDate.toISOString(),
        isOnOrAfterJoining: holidayFromDate >= employeeJoinDate
      });
      
      // Include holidays that are on or after the joining date
      if (holidayFromDate >= employeeJoinDate) {
        const holidayCount = holiday.totalHolidays || 1;
        publicHolidayDays += holidayCount;
        console.log(`  -> Including: ${holidayCount} day(s)`);
      } else {
        console.log(`  -> Excluding: before joining date`);
      }
    }

    console.log(`Total public holidays assigned: ${publicHolidayDays}`);
    return publicHolidayDays;
  }

  // Recalculate public holidays for all employees (called after holiday changes)
  async function recalculatePublicHolidaysForAllEmployees(year: number) {
    const allLeaveTypes = await storage.getAllLeaveTypes();
    const publicHoliday = allLeaveTypes.find(lt => lt.name === 'Public Holiday');
    
    if (!publicHoliday) return;

    const employees = await storage.getAllUserProfiles();
    const activeEmployees = employees.filter(emp => emp.status === 'Active' && emp.joiningDate);

    for (const employee of activeEmployees) {
      const joiningYear = new Date(employee.joiningDate!).getFullYear();
      
      // Only recalculate if employee was already working in this year
      if (joiningYear <= year) {
        const publicHolidayDays = await calculatePublicHolidaysForEmployee(
          employee.id,
          employee.joiningDate!,
          year
        );

        const existingLedger = await storage.getLeaveLedgerByUserAndType(
          employee.id,
          publicHoliday.id,
          year
        );

        if (existingLedger) {
          await storage.updateLeaveLedger(existingLedger.id, {
            totalLeaves: publicHolidayDays.toString(),
          });
        } else {
          await storage.createLeaveLedger({
            userId: employee.id,
            leaveTypeId: publicHoliday.id,
            totalLeaves: publicHolidayDays.toString(),
            usedLeaves: "0",
            year: year,
          });
        }
      }
    }
  }

  // Assign leave quota to all employees - HR and Admin only
  app.post("/api/leave-quota/assign-all", requireHROrAdmin, async (req, res) => {
    try {
      const { year } = req.body;

      if (!year) {
        return res.status(400).json({
          message: "Year is required"
        });
      }

      const assignmentYear = parseInt(year);

      // Get all leave types
      const allLeaveTypes = await storage.getAllLeaveTypes();
      const sickLeave = allLeaveTypes.find(lt => lt.name === 'Sick Leave');
      const plannedLeave = allLeaveTypes.find(lt => lt.name === 'Planned Leave');
      const publicHoliday = allLeaveTypes.find(lt => lt.name === 'Public Holiday');

      if (!sickLeave || !plannedLeave || !publicHoliday) {
        return res.status(400).json({
          message: "Required leave types (Sick Leave, Planned Leave, Public Holiday) not found"
        });
      }

      // Get all active employees
      const employees = await storage.getAllUserProfiles();
      const activeEmployees = employees.filter(emp => emp.status === 'Active');

      const results = [];
      const skipped = [];

      for (const employee of activeEmployees) {
        if (!employee.joiningDate) {
          skipped.push({
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            reason: 'No joining date'
          });
          continue;
        }

        const joiningDate = new Date(employee.joiningDate);
        const joiningYear = joiningDate.getFullYear();
        const joiningMonth = joiningDate.getMonth(); // 0-indexed
        const joiningDay = joiningDate.getDate();

        let sickLeaveDays = 0;
        let plannedLeaveDays = 0;
        let publicHolidayDays = 0;
        let isFirstHalf = false;
        let monthsRemaining = 12;

        // If employee joined in the assignment year
        if (joiningYear === assignmentYear) {
          // Calculate months remaining in the year
          monthsRemaining = 12 - joiningMonth;

          // Determine if joining in first half (1-15) or second half (16-end)
          isFirstHalf = joiningDay >= 1 && joiningDay <= 15;
          const isSecondHalf = joiningDay >= 16;

          if (isFirstHalf) {
            // Full month entitlement for joining month + remaining months
            sickLeaveDays = 0.5 * monthsRemaining;
            plannedLeaveDays = 2 * monthsRemaining;
          } else if (isSecondHalf) {
            // Half entitlement for joining month + full for remaining months
            sickLeaveDays = 0.25 + (0.5 * (monthsRemaining - 1));
            plannedLeaveDays = 1 + (2 * (monthsRemaining - 1));
          }

          // Calculate public holidays from actual DOJ
          publicHolidayDays = await calculatePublicHolidaysForEmployee(
            employee.id,
            employee.joiningDate,
            assignmentYear
          );
        } 
        // If employee joined before the assignment year, give full year entitlement
        else if (joiningYear < assignmentYear) {
          sickLeaveDays = 0.5 * 12; // 6 days per year
          plannedLeaveDays = 2 * 12; // 24 days per year
          
          // Calculate public holidays from start of assignment year
          // Use Jan 1 of assignment year as reference since employee was already working
          publicHolidayDays = await calculatePublicHolidaysForEmployee(
            employee.id,
            `${assignmentYear}-01-01`,
            assignmentYear
          );
          
          isFirstHalf = true;
          monthsRemaining = 12;
        }
        // If employee joins after the assignment year, skip
        else {
          skipped.push({
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            reason: `Joining year ${joiningYear} is after ${assignmentYear}`
          });
          continue;
        }

        // Assign Sick Leave
        const existingSickLedger = await storage.getLeaveLedgerByUserAndType(
          employee.id,
          sickLeave.id,
          assignmentYear
        );

        if (existingSickLedger) {
          await storage.updateLeaveLedger(existingSickLedger.id, {
            totalLeaves: sickLeaveDays.toFixed(1),
          });
        } else {
          await storage.createLeaveLedger({
            userId: employee.id,
            leaveTypeId: sickLeave.id,
            totalLeaves: sickLeaveDays.toFixed(1),
            usedLeaves: "0",
            year: assignmentYear,
          });
        }

        // Assign Planned Leave
        const existingPlannedLedger = await storage.getLeaveLedgerByUserAndType(
          employee.id,
          plannedLeave.id,
          assignmentYear
        );

        if (existingPlannedLedger) {
          await storage.updateLeaveLedger(existingPlannedLedger.id, {
            totalLeaves: plannedLeaveDays.toString(),
          });
        } else {
          await storage.createLeaveLedger({
            userId: employee.id,
            leaveTypeId: plannedLeave.id,
            totalLeaves: plannedLeaveDays.toString(),
            usedLeaves: "0",
            year: assignmentYear,
          });
        }

        // Assign Public Holidays (based on DOJ calculation)
        const existingPublicHolidayLedger = await storage.getLeaveLedgerByUserAndType(
          employee.id,
          publicHoliday.id,
          assignmentYear
        );

        if (existingPublicHolidayLedger) {
          await storage.updateLeaveLedger(existingPublicHolidayLedger.id, {
            totalLeaves: publicHolidayDays.toString(),
          });
        } else {
          await storage.createLeaveLedger({
            userId: employee.id,
            leaveTypeId: publicHoliday.id,
            totalLeaves: publicHolidayDays.toString(),
            usedLeaves: "0",
            year: assignmentYear,
          });
        }

        console.log(`Assigned leaves for ${employee.firstName} ${employee.lastName}:`, {
          joiningDate: employee.joiningDate,
          assignmentYear,
          sickLeaves: sickLeaveDays.toFixed(1),
          plannedLeaves: plannedLeaveDays,
          publicHolidays: publicHolidayDays
        });

        results.push({
          employeeId: employee.id,
          employeeName: `${employee.firstName} ${employee.lastName}`,
          joiningDate: employee.joiningDate,
          isFirstHalf,
          monthsRemaining,
          sickLeaves: sickLeaveDays.toFixed(1),
          plannedLeaves: plannedLeaveDays,
          publicHolidays: publicHolidayDays,
        });
      }

      res.json({
        message: `Leave quota assigned to ${results.length} employees for ${assignmentYear}`,
        count: results.length,
        skippedCount: skipped.length,
        details: results,
        skipped: skipped,
      });
    } catch (error: any) {
      console.error('Failed to assign leave quota:', error);
      res.status(500).json({ message: error.message || "Failed to assign leave quota" });
    }
  });

  // Assign leave quota to individual employee - HR and Admin only
  app.post("/api/leave-quota/assign-individual", requireHROrAdmin, async (req, res) => {
    try {
      const { userId, leaveTypeId, totalLeaves, year } = req.body;

      if (!userId || !leaveTypeId || !totalLeaves || !year) {
        return res.status(400).json({
          message: "User ID, leave type, total leaves, and year are required"
        });
      }

      // Verify employee exists
      const employee = await storage.getUserProfile(userId);
      if (!employee) {
        return res.status(404).json({ message: "Employee not found" });
      }

      // Check if ledger entry already exists
      const existingLedger = await storage.getLeaveLedgerByUserAndType(
        userId,
        leaveTypeId,
        year
      );

      let result;
      if (existingLedger) {
        // Update existing ledger
        result = await storage.updateLeaveLedger(existingLedger.id, {
          totalLeaves: totalLeaves.toString(),
        });
      } else {
        // Create new ledger entry
        result = await storage.createLeaveLedger({
          userId,
          leaveTypeId,
          totalLeaves: totalLeaves.toString(),
          usedLeaves: "0",
          year,
        });
      }

      res.json({
        message: `Leave quota assigned to ${employee.firstName} ${employee.lastName}`,
        ledger: result,
      });
    } catch (error: any) {
      console.error('Failed to assign individual leave quota:', error);
      res.status(500).json({ message: error.message || "Failed to assign leave quota" });
    }
  });

  // Auto-assign leaves to existing employees who joined Jan 1-15, 2025 - Admin only
  app.post("/api/leave-quota/assign-existing-employees", requireAdmin, async (req, res) => {
    try {
      const allEmployees = await storage.getAllUserProfiles();
      const allLeaveTypes = await storage.getAllLeaveTypes();
      
      const sickLeave = allLeaveTypes.find(lt => lt.name === 'Sick Leave');
      const plannedLeave = allLeaveTypes.find(lt => lt.name === 'Planned Leave');
      const publicHoliday = allLeaveTypes.find(lt => lt.name === 'Public Holiday');

      const processed = [];
      const skipped = [];

      for (const employee of allEmployees) {
        if (!employee.joiningDate) {
          skipped.push({
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            reason: 'No joining date'
          });
          continue;
        }

        const joiningDate = new Date(employee.joiningDate);
        const year = joiningDate.getFullYear();
        const month = joiningDate.getMonth();
        const day = joiningDate.getDate();

        // Check if joining between Jan 1-15, 2025
        if (year === 2025 && month === 0 && day >= 1 && day <= 15) {
          // Assign leaves for the next year (2026)
          const leaveYear = 2026;
          const fullYearMonths = 12;

          try {
            // Assign Sick Leave (0.5 per month for full year)
            if (sickLeave) {
              const sickLeaveDays = (0.5 * fullYearMonths).toFixed(1);
              const existing = await storage.getLeaveLedgerByUserAndType(employee.id, sickLeave.id, leaveYear);
              
              if (!existing) {
                await storage.createLeaveLedger({
                  userId: employee.id,
                  leaveTypeId: sickLeave.id,
                  totalLeaves: sickLeaveDays,
                  usedLeaves: "0",
                  year: leaveYear,
                });
              }
            }

            // Assign Planned Leave (2 per month for full year)
            if (plannedLeave) {
              const plannedLeaveDays = (2 * fullYearMonths).toString();
              const existing = await storage.getLeaveLedgerByUserAndType(employee.id, plannedLeave.id, leaveYear);
              
              if (!existing) {
                await storage.createLeaveLedger({
                  userId: employee.id,
                  leaveTypeId: plannedLeave.id,
                  totalLeaves: plannedLeaveDays,
                  usedLeaves: "0",
                  year: leaveYear,
                });
              }
            }

            // Assign Public Holiday (10 per year, fixed)
            if (publicHoliday) {
              const existing = await storage.getLeaveLedgerByUserAndType(employee.id, publicHoliday.id, leaveYear);
              
              if (!existing) {
                await storage.createLeaveLedger({
                  userId: employee.id,
                  leaveTypeId: publicHoliday.id,
                  totalLeaves: "10",
                  usedLeaves: "0",
                  year: leaveYear,
                });
              }
            }

            processed.push({
              employeeId: employee.id,
              employeeName: `${employee.firstName} ${employee.lastName}`,
              joiningDate: employee.joiningDate,
              leaveYear: leaveYear
            });
          } catch (error) {
            console.error(`Failed to assign leaves to ${employee.id}:`, error);
          }
        } else {
          skipped.push({
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            reason: `Joining date not in Jan 1-15, 2025 range (${employee.joiningDate})`
          });
        }
      }

      res.json({
        message: `Processed ${processed.length} employees, skipped ${skipped.length}`,
        processed,
        skipped
      });
    } catch (error: any) {
      console.error('Failed to assign leaves to existing employees:', error);
      res.status(500).json({ message: error.message || "Failed to assign leaves" });
    }
  });

  // Delete all leave quotas from all employees - HR and Admin only
  app.delete("/api/leave-quota/delete-all", requireHROrAdmin, async (req, res) => {
    try {
      await storage.deleteAllLeaveLedgers();
      res.json({
        message: "All leave quotas deleted successfully"
      });
    } catch (error: any) {
      console.error('Failed to delete all leave quotas:', error);
      res.status(500).json({ message: error.message || "Failed to delete leave quotas" });
    }
  });

  // Comp Off Routes
  app.get("/api/compoff/balance", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { CompOffCalculator } = await import('./compoff-calculator');
      const balance = await CompOffCalculator.getCompOffBalance(userId);
      res.json({ balance });
    } catch (error: any) {
      console.error('Failed to fetch Comp Off balance:', error);
      res.status(500).json({ message: error.message || "Failed to fetch Comp Off balance" });
    }
  });

  app.get("/api/compoff/ledger", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const { CompOffCalculator } = await import('./compoff-calculator');
      const ledger = await CompOffCalculator.getCompOffLedger(userId);
      res.json(ledger);
    } catch (error: any) {
      console.error('Failed to fetch Comp Off ledger:', error);
      res.status(500).json({ message: error.message || "Failed to fetch Comp Off ledger" });
    }
  });

  app.post("/api/compoff/expire-old", requireAdmin, async (req, res) => {
    try {
      const { CompOffCalculator } = await import('./compoff-calculator');
      const expiredCount = await CompOffCalculator.expireOldCompOffs();
      res.json({ 
        message: `Expired ${expiredCount} Comp Off records`,
        expiredCount 
      });
    } catch (error: any) {
      console.error('Failed to expire Comp Offs:', error);
      res.status(500).json({ message: error.message || "Failed to expire Comp Offs" });
    }
  });

  // Leave Carry Forward Routes
  app.post("/api/leave-carry-forward/process", requireHROrAdmin, async (req, res) => {
    try {
      const { fromYear, toYear } = req.body;

      if (!fromYear || !toYear) {
        return res.status(400).json({
          message: "fromYear and toYear are required"
        });
      }

      if (toYear !== fromYear + 1) {
        return res.status(400).json({
          message: "toYear must be exactly one year after fromYear"
        });
      }

      const results = await storage.processLeaveCarryForward(fromYear, toYear);

      res.json({
        message: `Processed carry forward for ${results.length} employees`,
        fromYear,
        toYear,
        results
      });
    } catch (error: any) {
      console.error('Failed to process carry forward:', error);
      res.status(500).json({ message: error.message || "Failed to process carry forward" });
    }
  });

  app.get("/api/leave-carry-forward/history", requireAuth, async (req, res) => {
    try {
      const userId = req.query.userId as string | undefined;
      const year = req.query.year ? parseInt(req.query.year as string) : undefined;

      const currentUserId = req.session.userId!;
      const currentUser = await storage.getUserProfile(currentUserId);
      
      let userRole = req.session.userRole;
      if (!userRole && currentUser?.roleId) {
        const role = await storage.getUserRole(currentUser.roleId);
        if (role) {
          userRole = {
            accessLevel: role.accessLevel,
            roleName: role.roleName
          };
        }
      }

      // Employees can only see their own history
      let queryUserId = userId;
      if (userRole?.accessLevel === 'Employee') {
        queryUserId = currentUserId;
      }

      const history = await storage.getCarryForwardHistory(queryUserId, year);
      res.json(history);
    } catch (error: any) {
      console.error('Failed to fetch carry forward history:', error);
      res.status(500).json({ message: error.message || "Failed to fetch history" });
    }
  });

  app.get("/api/leave-carry-forward/summary", requireHROrAdmin, async (req, res) => {
    try {
      const summary = await storage.getCarryForwardSummary();
      res.json(summary);
    } catch (error: any) {
      console.error('Failed to fetch carry forward summary:', error);
      res.status(500).json({ message: error.message || "Failed to fetch summary" });
    }
  });

  // Holiday Routes - All authenticated users can view
  app.get("/api/holidays", requireAuth, async (req, res) => {
    try {
      const holidays = await storage.getAllHolidays();
      res.json(holidays);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch holidays" });
    }
  });

  app.post("/api/holidays", requireHROrAdmin, async (req, res) => {
    try {
      const validated = insertHolidaySchema.parse(req.body);
      const holiday = await storage.createHoliday(validated);
      
      // Recalculate public holidays for all employees for this year
      const holidayYear = new Date(holiday.fromDate).getFullYear();
      await recalculatePublicHolidaysForAllEmployees(holidayYear);
      
      res.status(201).json(holiday);
    } catch (error) {
      res.status(400).json({ message: "Failed to create holiday" });
    }
  });

  app.patch("/api/holidays/:id", requireHROrAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const holiday = await storage.updateHoliday(id, req.body);
      if (!holiday) {
        return res.status(404).json({ message: "Holiday not found" });
      }
      
      // Recalculate public holidays for all employees for this year
      const holidayYear = new Date(holiday.fromDate).getFullYear();
      await recalculatePublicHolidaysForAllEmployees(holidayYear);
      
      res.json(holiday);
    } catch (error) {
      res.status(400).json({ message: "Failed to update holiday" });
    }
  });

  app.delete("/api/holidays/:id", requireHROrAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      // Get the holiday before deleting to know which year to recalculate
      const holiday = await storage.getHoliday(id);
      if (!holiday) {
        return res.status(404).json({ message: "Holiday not found" });
      }
      
      const holidayYear = new Date(holiday.fromDate).getFullYear();
      
      const deleted = await storage.deleteHoliday(id);
      if (!deleted) {
        return res.status(404).json({ message: "Holiday not found" });
      }
      
      // Recalculate public holidays for all employees for this year
      await recalculatePublicHolidaysForAllEmployees(holidayYear);
      
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ message: "Failed to delete holiday" });
    }
  });

  // Serve uploaded attachment files
  app.get("/api/attachments/:filename", requireAuth, async (req, res) => {
    try {
      const { filename } = req.params;
      const filePath = path.join(process.cwd(), 'attached_assets', filename);

      // Check if file exists
      const fs = await import('fs');
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ message: "Attachment not found" });
      }

      // Send the file
      res.sendFile(filePath);
    } catch (error) {
      console.error('Error serving attachment:', error);
      res.status(500).json({ message: "Failed to load attachment" });
    }
  });

  // Reimbursement Routes
  app.delete("/api/reimbursements/delete-all", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const user = await storage.getUserProfile(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      // Only allow Admin to delete all reimbursements
      let userRole = null;
      if (user.roleId) {
        userRole = await storage.getUserRole(user.roleId);
      }

      if (!userRole || userRole.accessLevel !== 'Admin') {
        return res.status(403).json({ message: "Only administrators can delete all reimbursements" });
      }

      // Delete all reimbursements from database
      // Assuming 'db' and 'reimbursements' are imported and correctly set up for deletion
      await db.delete(reimbursements);

      res.json({ message: "All reimbursements deleted successfully" });
    } catch (error) {
      console.error('Failed to delete reimbursements:', error);
      res.status(500).json({ message: "Failed to delete reimbursements" });
    }
  });

  app.get("/api/reimbursements", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const user = await storage.getUserProfile(userId);
      console.log('GET /api/reimbursements - Request received');
      console.log('GET /api/reimbursements - userId:', userId, 'userRole:', user?.userType);

      let reimbursements: Reimbursement[]; // Assuming Reimbursement is a defined type
      if (!user) {
        console.log('GET /api/reimbursements - User not found');
        return res.status(404).json({ message: "User not found" });
      }

      // Get the user's role to determine access level
      let userRole = null;
      if (user.roleId) {
        userRole = await storage.getUserRole(user.roleId);
      }

      // If user is Admin or HR, show all reimbursements
      // Assuming 'accessType' is a valid property for checking HR role
      if (userRole && (userRole.accessLevel === 'Admin' || userRole.accessType === 'HR')) {
        reimbursements = await storage.getAllReimbursements();
        console.log('GET /api/reimbursements - Admin/HR viewing all reimbursements:', reimbursements.length);
      } else if (userRole?.accessLevel === 'Accountant') {
        // Accountants can view all reimbursements for accounting approval
        reimbursements = await storage.getAllReimbursements();
        console.log('GET /api/reimbursements - Accountant viewing all reimbursements:', reimbursements.length);
      } else if (userRole?.accessLevel === 'Manager') {
        // Managers can only view reimbursements assigned to them and their own
        const allReimbursements = await storage.getAllReimbursements();
        reimbursements = allReimbursements.filter(r =>
          r.managerId === userId || r.userId === userId
        );
        console.log('GET /api/reimbursements - Manager viewing assigned reimbursements:', reimbursements.length);
      } else {
        // Employees only view their own
        reimbursements = await storage.getReimbursementsByUser(userId);
        console.log('GET /api/reimbursements - Employee viewing own reimbursements:', reimbursements.length);
      }

      const response = reimbursements || [];
      console.log('GET /api/reimbursements - Final response:', response.length, 'items');
      res.json(response);
    } catch (error) {
      console.error('Failed to fetch reimbursements:', error);
      res.status(500).json({ message: "Failed to fetch reimbursements" });
    }
  });

  app.post("/api/reimbursements", requireAuth, upload.single('attachment'), async (req, res) => {
    try {
      const userId = req.session.userId!;

      // Extract data from form fields
      const reimbursementData = {
        reimbursementTypeId: req.body.reimbursementTypeId,
        date: req.body.date,
        amount: req.body.amount,
        category: req.body.category,
        attachment: req.file ? req.file.filename : null, // Store the uploaded file name
        status: 'Pending',
      };

      // Get employee's manager
      const employee = await storage.getUserProfile(userId);
      let managerId = null;

      // Get the employee's role to check their level
      let employeeRole = null;
      if (employee?.roleId) {
        employeeRole = await storage.getUserRole(employee.roleId);
      }

      // If employee is Manager or has Manager access level, assign to Super Admin (Level 1)
      if (employeeRole && (employeeRole.accessLevel === 'Manager' || employeeRole.level === 2)) {
        const allEmployees = await storage.getAllUserProfiles();

        // Find a Super Admin (Level 1) to approve the reimbursement
        for (const emp of allEmployees) {
          if (emp.roleId && emp.id !== userId) {
            const role = await storage.getUserRole(emp.roleId);
            if (role && role.level === 1 && role.accessLevel === 'Admin') {
              managerId = emp.id;
              break;
            }
          }
        }
      } else if (employee?.departmentId) {
        // For other employees, find manager in the same department
        const allEmployees = await storage.getAllUserProfiles();

        for (const emp of allEmployees) {
          if (emp.departmentId === employee.departmentId &&
              emp.roleId &&
              emp.id !== userId) {

            // Check if this employee has a Manager role
            const role = await storage.getUserRole(emp.roleId);
            if (role && role.accessLevel === 'Manager') {
              managerId = emp.id;
              break;
            }
          }
        }
      }

      // Fallback to direct manager if no department manager found
      if (!managerId && employee?.managerId) {
        managerId = employee.managerId;
      }

      const validated = insertReimbursementSchema.parse({
        ...reimbursementData,
        userId, // Use authenticated user's ID
        managerId, // Set manager from department or direct manager
      });

      const reimbursement = await storage.createReimbursement(validated);

      // Send email notification to manager
      try {
        const manager = reimbursement.managerId ? await storage.getUserProfile(reimbursement.managerId) : null;
        const reimbTypes = await storage.getAllReimbursementTypes();
        const reimbTypeName = reimbTypes.find(rt => rt.id === reimbursement.reimbursementTypeId)?.name || 'Expense';

        if (employee && manager && manager.email) {
          await emailService.sendReimbursementNotification(
            `${employee.firstName} ${employee.lastName}`,
            manager.email,
            reimbTypeName,
            reimbursement.amount,
            reimbursement.category || 'No description provided'
          );
        }
      } catch (emailError) {
        console.error('Failed to send reimbursement notification email:', emailError);
        // Continue even if email fails
      }

      res.status(201).json(reimbursement);
    } catch (error: any) {
      console.error('Reimbursement creation error:', error);
      res.status(400).json({ message: error.message || "Failed to create reimbursement" });
    }
  });

  app.patch("/api/reimbursements/:id/approve-manager", allowRoles('Manager', 'HR', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { comments } = req.body;
      const managerId = req.session.userId!;

      const reimbursement = await storage.approveReimbursementByManager(id, managerId, comments);
      if (!reimbursement) {
        return res.status(404).json({ message: "Reimbursement not found" });
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(reimbursement.userId);
        const reimbTypes = await storage.getAllReimbursementTypes();
        const reimbTypeName = reimbTypes.find(rt => rt.id === reimbursement.reimbursementTypeId)?.name || 'Expense';

        if (employee && employee.email) {
          await emailService.sendReimbursementApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            reimbTypeName,
            reimbursement.amount,
            'Approved by Manager',
            comments
          );
        }
      } catch (emailError) {
        console.error('Failed to send reimbursement approval email:', emailError);
        // Continue even if email fails
      }

      res.json(reimbursement);
    } catch (error) {
      res.status(500).json({ message: "Failed to approve reimbursement" });
    }
  });

  app.patch("/api/reimbursements/:id/approve-accountant", allowRoles('Accountant', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { comments } = req.body;
      const accountantId = req.session.userId!;

      // Get the reimbursement first to check attachment
      const existingReimbursement = await storage.getReimbursement(id);
      if (!existingReimbursement) {
        return res.status(404).json({ message: "Reimbursement not found" });
      }

      // Check if attachment exists and set appropriate status
      const hasAttachment = existingReimbursement.attachment && existingReimbursement.attachment.trim() !== '';
      const finalStatus = hasAttachment ? 'Payment in Progress' : 'Missing File';

      const reimbursement = await storage.approveReimbursementByAccountant(id, accountantId, comments, finalStatus);
      if (!reimbursement) {
        return res.status(404).json({ message: "Reimbursement not found" });
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(reimbursement.userId);
        const reimbTypes = await storage.getAllReimbursementTypes();
        const reimbTypeName = reimbTypes.find(rt => rt.id === reimbursement.reimbursementTypeId)?.name || 'Expense';

        if (employee && employee.email) {
          await emailService.sendReimbursementApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            reimbTypeName,
            reimbursement.amount,
            finalStatus,
            comments || (hasAttachment ? 'Approved and payment in progress' : 'Missing attachment file')
          );
        }
      } catch (emailError) {
        console.error('Failed to send reimbursement approval email:', emailError);
        // Continue even if email fails
      }

      res.json(reimbursement);
    } catch (error) {
      res.status(500).json({ message: "Failed to approve reimbursement" });
    }
  });

  app.patch("/api/reimbursements/:id/reject", allowRoles('Manager', 'HR', 'Accountant', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { comments } = req.body;
      const userId = req.session.userId!;

      if (!comments) {
        return res.status(400).json({ message: "Comments are required for rejection" });
      }

      const reimbursement = await storage.rejectReimbursement(id, userId, comments);
      if (!reimbursement) {
        return res.status(404).json({ message: "Reimbursement not found" });
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(reimbursement.userId);
        const reimbTypes = await storage.getAllReimbursementTypes();
        const reimbTypeName = reimbTypes.find(rt => rt.id === reimbursement.reimbursementTypeId)?.name || 'Expense';

        if (employee && employee.email) {
          await emailService.sendReimbursementApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            reimbTypeName,
            reimbursement.amount,
            reimbursement.status, // Will be "Rejected by Manager" or "Rejected by Accountant"
            comments
          );
        }
      } catch (emailError) {
        console.error('Failed to send reimbursement rejection email:', emailError);
        // Continue even if email fails
      }

      res.json(reimbursement);
    } catch (error) {
      res.status(500).json({ message: "Failed to reject reimbursement" });
    }
  });

  // Mark reimbursement payment as completed
  app.patch("/api/reimbursements/:id/complete-payment", allowRoles('Accountant', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const { paymentReference } = req.body;

      const reimbursement = await storage.getReimbursement(id);
      if (!reimbursement) {
        return res.status(404).json({ message: "Reimbursement not found" });
      }

      if (reimbursement.status !== 'Payment in Progress') {
        return res.status(400).json({ message: "Reimbursement is not in payment in progress status" });
      }

      const updated = await storage.completeReimbursementPayment(id, paymentReference);
      if (!updated) {
        return res.status(404).json({ message: "Failed to update payment status" });
      }

      // Send email notification to employee
      try {
        const employee = await storage.getUserProfile(updated.userId);
        const reimbTypes = await storage.getAllReimbursementTypes();
        const reimbTypeName = reimbTypes.find(rt => rt.id === updated.reimbursementTypeId)?.name || 'Expense';

        if (employee && employee.email) {
          await emailService.sendReimbursementApprovalNotification(
            employee.email,
            `${employee.firstName} ${employee.lastName}`,
            reimbTypeName,
            updated.amount,
            'Paid',
            `Payment completed. Reference: ${paymentReference || 'N/A'}`
          );
        }
      } catch (emailError) {
        console.error('Failed to send payment completion email:', emailError);
      }

      res.json(updated);
    } catch (error) {
      console.error('Failed to complete payment:', error);
      res.status(500).json({ message: "Failed to complete payment" });
    }
  });

  // Reimbursement Type Routes - All authenticated users can view
  app.get("/api/reimbursement-types", requireAuth, async (req, res) => {
    try {
      const types = await storage.getAllReimbursementTypes();
      res.json(types);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch reimbursement types" });
    }
  });

  // Payroll Routes - Employees see their own, Admin sees all
  app.get("/api/payroll", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId!;
      const currentUser = await storage.getUserProfile(userId);

      if (!currentUser) {
        return res.status(404).json({ message: "User not found" });
      }

      let userRole = req.session.userRole;
      if (!userRole && currentUser.roleId) {
        const role = await storage.getUserRole(currentUser.roleId);
        if (role) {
          userRole = {
            accessLevel: role.accessLevel,
            roleName: role.roleName
          };
        }
      }

      // Super Admin can view all payrolls
      if (userRole?.accessLevel === 'Admin') {
        const payrolls = await storage.getAllPayrolls();
        res.json(payrolls);
      } else {
        // Other employees see only their own payroll
        const payrolls = await storage.getPayrollsByUser(userId);
        res.json(payrolls);
      }
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch payroll" });
    }
  });

  app.post("/api/payroll/generate", requireAdmin, async (req, res) => {
    try {
      const { userId, month, year } = req.body;

      if (!userId || !month || !year) {
        return res.status(400).json({ message: "userId, month, and year are required" });
      }

      // Check if employee has compensation/CTC setup
      const compensation = await storage.getEmployeeCompensation(userId);
      if (!compensation || compensation.length === 0) {
        return res.status(400).json({
          message: "Cannot generate payroll: Employee does not have salary/CTC setup. Please configure salary components first."
        });
      }

      // Check if employee has bank details
      const bankDetails = await storage.getBankDetailsByUser(userId);
      if (!bankDetails || bankDetails.length === 0) {
        return res.status(400).json({
          message: "Cannot generate payroll: Employee does not have bank details. Please add bank details first."
        });
      }

      const { PayrollCalculator } = await import('./payroll-calculator');
      const payroll = await PayrollCalculator.generatePayroll(userId, month, year);

      res.status(201).json(payroll);
    } catch (error: any) {
      console.error('Payroll generation error:', error);
      res.status(400).json({ message: error.message || "Failed to generate payroll" });
    }
  });

  app.post("/api/payroll/generate-bulk", requireAdmin, async (req, res) => {
    try {
      const { month, year } = req.body;

      if (!month || !year) {
        return res.status(400).json({ message: "month and year are required" });
      }

      // Get all active employees
      const employees = await storage.getAllUserProfiles();
      const activeEmployees = employees.filter(emp => emp.status === 'Active');

      const { PayrollCalculator } = await import('./payroll-calculator');
      const results = [];
      const errors = [];
      const skipped = [];

      for (const employee of activeEmployees) {
        try {
          // Check if employee has compensation/CTC setup
          const compensation = await storage.getEmployeeCompensation(employee.id);
          if (!compensation || compensation.length === 0) {
            skipped.push({
              employeeId: employee.id,
              employeeName: `${employee.firstName} ${employee.lastName}`,
              reason: 'No salary/CTC setup'
            });
            continue;
          }

          // Check if employee has bank details
          const bankDetails = await storage.getBankDetailsByUser(employee.id);
          if (!bankDetails || bankDetails.length === 0) {
            skipped.push({
              employeeId: employee.id,
              employeeName: `${employee.firstName} ${employee.lastName}`,
              reason: 'No bank details'
            });
            continue;
          }

          const payroll = await PayrollCalculator.generatePayroll(employee.id, month, year);
          results.push(payroll);
        } catch (error: any) {
          errors.push({
            employeeId: employee.id,
            employeeName: `${employee.firstName} ${employee.lastName}`,
            error: error.message
          });
        }
      }

      res.json({
        message: `Generated ${results.length} payrolls successfully`,
        successCount: results.length,
        errorCount: errors.length,
        skippedCount: skipped.length,
        results,
        errors,
        skipped
      });
    } catch (error: any) {
      console.error('Bulk payroll generation error:', error);
      res.status(500).json({ message: error.message || "Failed to generate bulk payroll" });
    }
  });

  app.post("/api/payroll", requireAdmin, async (req, res) => {
    try {
      const validated = insertPayrollSchema.parse(req.body);
      const payroll = await storage.createPayroll(validated);
      res.status(201).json(payroll);
    } catch (error) {
      res.status(400).json({ message: "Failed to create payroll" });
    }
  });

  app.patch("/api/payroll/:id/approve", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const approverId = 'admin-user'; // In production, get from session

      const payroll = await storage.approvePayroll(id, approverId);
      if (!payroll) {
        return res.status(404).json({ message: "Payroll not found" });
      }

      res.json(payroll);
    } catch (error) {
      res.status(500).json({ message: "Failed to approve payroll" });
    }
  });

  // Salary Components Routes
  app.get("/api/salary-components", requireAdmin, async (req, res) => {
    try {
      const components = await storage.getAllSalaryComponents();
      res.json(components);
    } catch (error: any) {
      console.error('Error fetching salary components:', error);
      res.status(500).json({ message: error.message || "Failed to fetch salary components" });
    }
  });

  app.post("/api/salary-components", requireAdmin, async (req, res) => {
    try {
      const component = await storage.createSalaryComponent(req.body);
      res.status(201).json(component);
    } catch (error: any) {
      console.error('Error creating salary component:', error);
      res.status(400).json({ message: error.message || "Failed to create salary component" });
    }
  });

  app.patch("/api/salary-components/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const component = await storage.updateSalaryComponent(id, req.body);
      if (!component) {
        return res.status(404).json({ message: "Salary component not found" });
      }
      res.json(component);
    } catch (error: any) {
      console.error('Error updating salary component:', error);
      res.status(400).json({ message: error.message || "Failed to update salary component" });
    }
  });

  // Remove salary component from all employees
  app.post("/api/salary-components/:id/remove-from-all", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      // Get all employees
      const allEmployees = await storage.getAllUserProfiles();
      let removedCount = 0;
      
      for (const employee of allEmployees) {
        const compensation = await storage.getEmployeeCompensation(employee.id);
        const componentToRemove = compensation.find(comp => comp.componentId === id);
        
        if (componentToRemove) {
          await storage.deleteEmployeeCompensation(componentToRemove.id);
          removedCount++;
        }
      }
      
      res.json({ 
        message: `Removed component from ${removedCount} employee(s)`,
        count: removedCount
      });
    } catch (error: any) {
      console.error('Error removing component from employees:', error);
      res.status(500).json({ message: error.message || "Failed to remove component from employees" });
    }
  });

  app.delete("/api/salary-components/:id", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      // Check if this component is being used in any employee compensation
      const allEmployees = await storage.getAllUserProfiles();
      let isInUse = false;
      let employeesUsingComponent: string[] = [];
      
      for (const employee of allEmployees) {
        const compensation = await storage.getEmployeeCompensation(employee.id);
        if (compensation.some(comp => comp.componentId === id)) {
          isInUse = true;
          employeesUsingComponent.push(`${employee.firstName} ${employee.lastName}`);
        }
      }
      
      if (isInUse) {
        return res.status(400).json({ 
          message: `Cannot delete this salary component. It is currently assigned to ${employeesUsingComponent.length} employee(s): ${employeesUsingComponent.slice(0, 3).join(', ')}${employeesUsingComponent.length > 3 ? '...' : ''}. Please remove it from all employees first or use the "Remove from All" option.`,
          employeesCount: employeesUsingComponent.length
        });
      }
      
      await storage.deleteSalaryComponent(id);
      res.status(204).send();
    } catch (error: any) {
      console.error('Error deleting salary component:', error);
      res.status(500).json({ message: error.message || "Failed to delete salary component" });
    }
  });

  // Employee Compensation Routes
  app.get("/api/employees/:userId/compensation", allowRoles('HR', 'Accountant', 'Admin'), async (req, res) => {
    try {
      const { userId } = req.params;
      const compensation = await storage.getEmployeeCompensation(userId);
      res.json(compensation);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch employee compensation" });
    }
  });

  // Bulk assign salary components to an employee
  app.post("/api/employees/:userId/compensation/bulk", allowRoles('HR', 'Admin'), async (req, res) => {
    try {
      const { userId } = req.params;
      const { components } = req.body;

      if (!Array.isArray(components) || components.length === 0) {
        return res.status(400).json({ message: "Components array is required" });
      }

      // Verify employee exists
      const employee = await storage.getUserProfile(userId);
      if (!employee) {
        return res.status(404).json({ message: "Employee not found" });
      }

      // Create all compensation entries
      const results = [];
      const today = new Date().toISOString().split('T')[0];

      for (const component of components) {
        if (component.componentId && component.amount) {
          const compensation = await storage.createEmployeeCompensation({
            userId,
            componentId: component.componentId,
            amount: component.amount,
            effectiveFrom: today,
            effectiveTo: null,
            isActive: true,
          });
          results.push(compensation);
        }
      }

      res.json({
        message: `Added ${results.length} salary components to ${employee.firstName} ${employee.lastName}`,
        components: results,
      });
    } catch (error: any) {
      console.error('Failed to bulk assign compensation:', error);
      res.status(500).json({ message: error.message || "Failed to assign compensation" });
    }
  });

  app.post("/api/employees/:userId/compensation", allowRoles('HR', 'Admin'), async (req, res) => {
    try {
      const { userId } = req.params;
      const compensation = await storage.createEmployeeCompensation({
        ...req.body,
        userId
      });
      res.status(201).json(compensation);
    } catch (error) {
      res.status(400).json({ message: "Failed to create compensation" });
    }
  });

  app.patch("/api/compensation/:id", allowRoles('HR', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      const compensation = await storage.updateEmployeeCompensation(id, req.body);
      if (!compensation) {
        return res.status(404).json({ message: "Compensation not found" });
      }
      res.json(compensation);
    } catch (error) {
      res.status(400).json({ message: "Failed to update compensation" });
    }
  });

  app.delete("/api/compensation/:id", allowRoles('HR', 'Admin'), async (req, res) => {
    try {
      const { id } = req.params;
      await storage.deleteEmployeeCompensation(id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ message: "Failed to delete compensation" });
    }
  });

  // My Compensation Route - Employees can view their own compensation
  app.get("/api/my-compensation", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const compensation = await storage.getEmployeeCompensation(userId);
      const components = await storage.getAllSalaryComponents();
      const today = new Date();
      today.setHours(0, 0, 0, 0); // Normalize to start of day

      // Helper function to compare dates at day precision
      const parseDate = (dateStr: string | null | undefined): Date | null => {
        if (!dateStr) return null;
        const d = new Date(dateStr);
        d.setHours(0, 0, 0, 0);
        return isNaN(d.getTime()) ? null : d;
      };

      // Filter for active compensation records within effective date range
      const activeCompensation = compensation.filter(comp => {
        // Check if isActive is truthy (handles boolean, string "true", or 1)
        if (!Boolean(comp.isActive)) return false;

        // Check effective from date (must be on or before today)
        const fromDate = parseDate(comp.effectiveFrom);
        if (fromDate && fromDate > today) return false;

        // Check effective to date (must be on or after today if set)
        const toDate = parseDate(comp.effectiveTo);
        if (toDate && toDate < today) return false;

        return true;
      });

      // Type for valid compensation with details
      interface CompensationWithDetails {
        id: string;
        userId: string;
        componentId: string;
        amount: string;
        effectiveFrom: string;
        effectiveTo: string | null;
        isActive: boolean | null;
        createdAt: Date | null;
        componentName: string;
        componentType: string;
        annualAmount: number;
        monthlyAmount: number;
      }

      // Combine compensation with component details and calculate monthly amounts
      // Only include components with valid salary component metadata
      const compensationWithDetails: CompensationWithDetails[] = activeCompensation
        .map(comp => {
          const component = components.find(c => c.id === comp.componentId);

          // Skip if component metadata is missing or inactive
          if (!component || !Boolean(component.isActive)) {
            return null;
          }

          const annualAmount = parseFloat(comp.amount) || 0;
          const monthlyAmount = annualAmount / 12;

          return {
            ...comp,
            componentName: component.name,
            componentType: component.type,
            annualAmount,
            monthlyAmount: Math.round(monthlyAmount * 100) / 100
          } as CompensationWithDetails;
        })
        .filter((comp): comp is CompensationWithDetails => comp !== null);

      // Calculate totals only from valid, active components
      // Earnings are positive, Deductions are tracked separately (as positive numbers)
      const totalAnnualEarnings = compensationWithDetails
        .filter(c => c.componentType === 'Earning')
        .reduce((sum, c) => sum + c.annualAmount, 0);

      const totalAnnualDeductions = compensationWithDetails
        .filter(c => c.componentType === 'Deduction')
        .reduce((sum, c) => sum + c.annualAmount, 0);

      res.json({
        components: compensationWithDetails,
        summary: {
          totalAnnualEarnings,
          totalAnnualDeductions,
          totalAnnualSalary: totalAnnualEarnings - totalAnnualDeductions,
          totalMonthlyEarnings: Math.round((totalAnnualEarnings / 12) * 100) / 100,
          totalMonthlyDeductions: Math.round((totalAnnualDeductions / 12) * 100) / 100,
          totalMonthlySalary: Math.round(((totalAnnualEarnings - totalAnnualDeductions) / 12) * 100) / 100
        }
      });
    } catch (error) {
      console.error('Error fetching my compensation:', error);
      res.status(500).json({ message: "Failed to fetch compensation" });
    }
  });

  // Bank Details Routes

  // Employee self-service - view own bank details
  app.get("/api/my-bank-details", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const bankDetails = await storage.getBankDetailsByUser(userId);
      res.json(bankDetails);
    } catch (error) {
      console.error('Error fetching bank details:', error);
      res.status(500).json({ message: "Failed to fetch bank details" });
    }
  });

  // Employee self-service - create bank details
  app.post("/api/my-bank-details", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      // Remove confirmAccountNumber from payload as it's only for validation
      const { confirmAccountNumber, ...bankData } = req.body;

      const details = await storage.createBankDetails({
        ...bankData,
        userId,
      });
      res.status(201).json(details);
    } catch (error) {
      console.error('Error creating bank details:', error);
      res.status(500).json({ message: "Failed to create bank details" });
    }
  });

  // Employee self-service - update own bank details
  app.patch("/api/my-bank-details/:id", requireAuth, async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) {
        return res.status(401).json({ message: "Not authenticated" });
      }

      const { id } = req.params;

      // Verify the bank details belong to the user
      const existingDetails = await storage.getBankDetailsByUser(userId);
      const ownsBankDetails = existingDetails.some(d => d.id === id);

      if (!ownsBankDetails) {
        return res.status(403).json({ message: "Not authorized to update these bank details" });
      }

      // Remove confirmAccountNumber from payload as it's only for validation
      const { confirmAccountNumber, ...bankData } = req.body;

      const details = await storage.updateBankDetails(id, bankData);
      if (!details) {
        return res.status(404).json({ message: "Bank details not found" });
      }
      res.json(details);
    } catch (error) {
      console.error('Error updating bank details:', error);
      res.status(500).json({ message: "Failed to update bank details" });
    }
  });

  // Admin - view bank details for an employee
  app.get("/api/employees/:userId/bank-details", requireAuth, allowRoles(['Admin', 'HR']), async (req, res) => {
    try {
      const { userId } = req.params;
      const bankDetails = await storage.getBankDetailsByUser(userId);
      res.json(bankDetails);
    } catch (error) {
      console.error('Error fetching employee bank details:', error);
      res.status(500).json({ message: "Failed to fetch bank details" });
    }
  });

  // Admin - create bank details for an employee
  app.post("/api/employees/:userId/bank-details", requireAuth, allowRoles(['Admin', 'HR']), async (req, res) => {
    try {
      const { userId } = req.params;

      // Verify employee exists
      const employee = await storage.getUserProfile(userId);
      if (!employee) {
        return res.status(404).json({ message: "Employee not found" });
      }

      // Remove confirmAccountNumber from payload as it's only for validation
      const { confirmAccountNumber, ...bankData } = req.body;

      const details = await storage.createBankDetails({
        ...bankData,
        userId,
      });
      res.status(201).json(details);
    } catch (error) {
      console.error('Error creating employee bank details:', error);
      res.status(500).json({ message: "Failed to create bank details" });
    }
  });

  // Admin - update bank details for an employee
  app.patch("/api/employees/:userId/bank-details/:id", requireAuth, allowRoles(['Admin', 'HR']), async (req, res) => {
    try {
      const { userId, id } = req.params;

      // Verify the bank details belong to this employee
      const existingDetails = await storage.getBankDetailsByUser(userId);
      const belongsToEmployee = existingDetails.some(d => d.id === id);

      if (!belongsToEmployee) {
        return res.status(404).json({ message: "Bank details not found for this employee" });
      }

      // Remove confirmAccountNumber from payload as it's only for validation
      const { confirmAccountNumber, ...bankData } = req.body;

      const details = await storage.updateBankDetails(id, bankData);
      if (!details) {
        return res.status(404).json({ message: "Bank details not found" });
      }
      res.json(details);
    } catch (error) {
      console.error('Error updating employee bank details:', error);
      res.status(500).json({ message: "Failed to update bank details" });
    }
  });

  // Admin - delete bank details for an employee
  app.delete("/api/employees/:userId/bank-details/:id", requireAuth, allowRoles(['Admin', 'HR']), async (req, res) => {
    try {
      const { userId, id } = req.params;

      // Verify the bank details belong to this employee
      const existingDetails = await storage.getBankDetailsByUser(userId);
      const belongsToEmployee = existingDetails.some(d => d.id === id);

      if (!belongsToEmployee) {
        return res.status(404).json({ message: "Bank details not found for this employee" });
      }

      const success = await storage.deleteBankDetails(id);
      if (!success) {
        return res.status(404).json({ message: "Bank details not found" });
      }
      res.json({ message: "Bank details deleted successfully" });
    } catch (error) {
      console.error('Error deleting employee bank details:', error);
      res.status(500).json({ message: "Failed to delete bank details" });
    }
  });

  // Company Routes - All authenticated users can view
  app.get("/api/company", requireAuth, async (req, res) => {
    try {
      const companies = await storage.getAllCompanies();
      // Return first company or default MIDCAI data
      const company = companies[0] || {
        id: 'midcai',
        name: 'MIDCAI',
        costCenter: null,
        country: 'India',
        dateOfEstablishment: '2020-01-01',
      };
      res.json(company);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch company" });
    }
  });

  // Department Routes - All authenticated users can view
  app.get("/api/departments", requireAuth, async (req, res) => {
    try {
      const departments = await storage.getAllDepartments();
      res.json(departments);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch departments" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}