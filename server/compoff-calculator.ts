
import { db } from './db';
import { attendance, holidays, compOffLedger } from '@shared/schema';
import { eq, and, lte, gte, or } from 'drizzle-orm';

export class CompOffCalculator {
  /**
   * Calculate and grant Comp Off based on attendance on non-working days
   */
  static async calculateCompOff(attendanceId: string): Promise<void> {
    // Get attendance record
    const [attendanceRecord] = await db
      .select()
      .from(attendance)
      .where(eq(attendance.id, attendanceId))
      .limit(1);

    if (!attendanceRecord) {
      throw new Error('Attendance record not found');
    }

    // Check if this is a non-working day (weekend or holiday)
    const isNonWorkingDay = await this.isNonWorkingDay(
      attendanceRecord.attendanceDate,
      attendanceRecord.userId
    );

    if (!isNonWorkingDay) {
      console.log('Attendance is not on a non-working day. No Comp Off granted.');
      return;
    }

    // Check if already has comp off for this attendance
    const [existing] = await db
      .select()
      .from(compOffLedger)
      .where(eq(compOffLedger.attendanceId, attendanceId))
      .limit(1);

    if (existing) {
      console.log('Comp Off already granted for this attendance');
      return;
    }

    // Calculate working hours
    if (!attendanceRecord.checkIn || !attendanceRecord.checkOut) {
      console.log('Missing check-in or check-out time. Cannot calculate Comp Off.');
      return;
    }

    const checkInTime = new Date(attendanceRecord.checkIn).getTime();
    const checkOutTime = new Date(attendanceRecord.checkOut).getTime();
    const hoursWorked = (checkOutTime - checkInTime) / (1000 * 60 * 60);

    // Apply Comp Off rules
    let compOffDays = 0;

    if (hoursWorked < 4) {
      console.log(`Worked ${hoursWorked.toFixed(2)} hours. Less than 4 hours. No Comp Off granted.`);
      return;
    } else if (hoursWorked >= 4 && hoursWorked < 8) {
      compOffDays = 0.5;
      console.log(`Worked ${hoursWorked.toFixed(2)} hours. Granting 0.5 Comp Off.`);
    } else if (hoursWorked >= 8) {
      compOffDays = 1.0;
      console.log(`Worked ${hoursWorked.toFixed(2)} hours. Granting 1.0 Comp Off.`);
    }

    // Calculate expiry date (3 months from earned date)
    const earnedDate = new Date(attendanceRecord.attendanceDate);
    const expiryDate = new Date(earnedDate);
    expiryDate.setMonth(expiryDate.getMonth() + 3);

    // Create Comp Off ledger entry
    await db.insert(compOffLedger).values({
      userId: attendanceRecord.userId,
      attendanceId: attendanceId,
      earnedDate: attendanceRecord.attendanceDate,
      expiryDate: expiryDate.toISOString().split('T')[0],
      compOffDays: compOffDays.toString(),
      usedDays: "0",
      status: "Active",
    });

    console.log(`Comp Off of ${compOffDays} days granted to user ${attendanceRecord.userId}`);
  }

  /**
   * Check if a date is a non-working day (weekend or holiday)
   * Weekends are Saturday (6) and Sunday (0)
   */
  private static async isNonWorkingDay(date: string, userId: string): Promise<boolean> {
    const dateObj = new Date(date);
    const dayOfWeek = dateObj.getDay();

    // Check if weekend (Saturday=6 or Sunday=0)
    // These are fixed weekends for all employees globally
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      console.log(`${date} is a weekend (day ${dayOfWeek})`);
      return true;
    }

    // Check if holiday
    const holidayRecords = await db
      .select()
      .from(holidays)
      .where(
        and(
          lte(holidays.fromDate, date),
          gte(holidays.toDate, date)
        )
      );

    if (holidayRecords.length > 0) {
      console.log(`${date} is a holiday`);
    }

    return holidayRecords.length > 0;
  }

  /**
   * Get available Comp Off balance for a user
   */
  static async getCompOffBalance(userId: string): Promise<number> {
    const activeCompOffs = await db
      .select()
      .from(compOffLedger)
      .where(
        and(
          eq(compOffLedger.userId, userId),
          eq(compOffLedger.status, 'Active')
        )
      );

    let totalAvailable = 0;
    for (const record of activeCompOffs) {
      const available = parseFloat(record.compOffDays) - parseFloat(record.usedDays || "0");
      totalAvailable += available;
    }

    return totalAvailable;
  }

  /**
   * Consume Comp Off when leave is approved
   */
  static async consumeCompOff(userId: string, daysToConsume: number): Promise<void> {
    // Get active comp offs sorted by expiry date (oldest first - FIFO)
    const activeCompOffs = await db
      .select()
      .from(compOffLedger)
      .where(
        and(
          eq(compOffLedger.userId, userId),
          eq(compOffLedger.status, 'Active')
        )
      )
      .orderBy(compOffLedger.expiryDate);

    let remainingToConsume = daysToConsume;

    for (const record of activeCompOffs) {
      if (remainingToConsume <= 0) break;

      const available = parseFloat(record.compOffDays) - parseFloat(record.usedDays || "0");
      const toConsume = Math.min(available, remainingToConsume);

      const newUsedDays = parseFloat(record.usedDays || "0") + toConsume;
      const newStatus = newUsedDays >= parseFloat(record.compOffDays) ? 'Fully Used' : 'Active';

      await db
        .update(compOffLedger)
        .set({
          usedDays: newUsedDays.toString(),
          status: newStatus,
        })
        .where(eq(compOffLedger.id, record.id));

      remainingToConsume -= toConsume;
    }

    if (remainingToConsume > 0) {
      throw new Error(`Insufficient Comp Off balance. Needed ${daysToConsume}, but only had ${daysToConsume - remainingToConsume}`);
    }
  }

  /**
   * Expire Comp Offs older than 3 months
   */
  static async expireOldCompOffs(): Promise<number> {
    const today = new Date().toISOString().split('T')[0];

    const expiredRecords = await db
      .update(compOffLedger)
      .set({ status: 'Expired' })
      .where(
        and(
          eq(compOffLedger.status, 'Active'),
          lte(compOffLedger.expiryDate, today)
        )
      )
      .returning();

    console.log(`Expired ${expiredRecords.length} Comp Off records`);
    return expiredRecords.length;
  }

  /**
   * Get Comp Off ledger for a user
   */
  static async getCompOffLedger(userId: string): Promise<any[]> {
    return await db
      .select()
      .from(compOffLedger)
      .where(eq(compOffLedger.userId, userId))
      .orderBy(compOffLedger.earnedDate);
  }
}
