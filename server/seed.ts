import { db } from './db';
import { userRoles, userProfiles, leaveTypes, reimbursementTypes, userTypes, departments, reimbursements } from '@shared/schema';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { storage } from './storage';
import { randomUUID } from 'crypto';

export async function seedDatabase() {
  console.log('Seed function called - no auto-generation will be performed');

  // Check if already seeded
  const existingDepts = await db.select().from(departments);
  if (existingDepts.length > 0) {
    console.log('Data exists in database');
    return;
  }

  console.log('No seed data will be auto-generated');
  console.log('Please create departments, roles, and employees manually through the application');
}