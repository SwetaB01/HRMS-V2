
import { Download, FileText, Calendar, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useUser } from "@/hooks/use-user";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";

export default function Reports() {
  const { data: user } = useUser();
  const { toast } = useToast();
  const [generatingReport, setGeneratingReport] = useState<string | null>(null);

  // Fetch all necessary data - Super Admin sees all, others see only their own
  const { data: employees = [] } = useQuery<any[]>({
    queryKey: ["/api/employees"],
    enabled: !!user,
  });

  const { data: allAttendance = [] } = useQuery<any[]>({
    queryKey: ["/api/attendance"],
    enabled: !!user,
  });

  const { data: allLeaves = [] } = useQuery<any[]>({
    queryKey: ["/api/leaves"],
    enabled: !!user,
  });

  const { data: allReimbursements = [] } = useQuery<any[]>({
    queryKey: ["/api/reimbursements"],
    enabled: !!user,
  });

  const { data: allPayrolls = [] } = useQuery<any[]>({
    queryKey: ["/api/payroll"],
    enabled: !!user,
  });

  // Filter data based on user role
  const attendance = user?.accessLevel === 'Admin' 
    ? allAttendance 
    : allAttendance.filter((a: any) => a.userId === user?.id);
  
  const leaves = user?.accessLevel === 'Admin'
    ? allLeaves
    : allLeaves.filter((l: any) => l.userId === user?.id);
  
  const reimbursements = user?.accessLevel === 'Admin'
    ? allReimbursements
    : allReimbursements.filter((r: any) => r.userId === user?.id);
  
  const payrolls = user?.accessLevel === 'Admin'
    ? allPayrolls
    : allPayrolls.filter((p: any) => p.userId === user?.id);

  const generateAttendanceReport = () => {
    setGeneratingReport('attendance');
    try {
      // Create CSV content
      const headers = ['Employee ID', 'Name', 'Date', 'Status', 'Check In', 'Check Out', 'Duration (hrs)'];
      const rows = attendance.map((record: any) => {
        const employee = employees.find(e => e.id === record.userId);
        const employeeName = employee ? `${employee.firstName} ${employee.lastName}` : 'Unknown';
        const checkIn = record.checkIn ? new Date(record.checkIn).toLocaleTimeString() : '-';
        const checkOut = record.checkOut ? new Date(record.checkOut).toLocaleTimeString() : '-';
        
        return [
          employee?.id || '-',
          employeeName,
          record.attendanceDate,
          record.status,
          checkIn,
          checkOut,
          record.totalDuration || '0'
        ];
      });

      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.join(','))
      ].join('\n');

      // Download CSV
      const blob = new Blob([csvContent], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_report_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);

      toast({
        title: "Success",
        description: "Attendance report downloaded successfully",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to generate attendance report",
        variant: "destructive",
      });
    } finally {
      setGeneratingReport(null);
    }
  };

  const generateLeaveReport = () => {
    setGeneratingReport('leave');
    try {
      // Create CSV content
      const headers = ['Employee ID', 'Name', 'Leave Type', 'From Date', 'To Date', 'Days', 'Status', 'Reason'];
      const rows = leaves.map((leave: any) => {
        const employee = employees.find(e => e.id === leave.userId);
        const employeeName = employee ? `${employee.firstName} ${employee.lastName}` : 'Unknown';
        const days = leave.halfDay ? '0.5' : Math.ceil((new Date(leave.toDate).getTime() - new Date(leave.fromDate).getTime()) / (1000 * 60 * 60 * 24)) + 1;
        
        return [
          employee?.id || '-',
          employeeName,
          leave.leaveTypeId || '-',
          leave.fromDate,
          leave.toDate,
          days,
          leave.status,
          `"${leave.reason?.replace(/"/g, '""') || '-'}"`
        ];
      });

      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.join(','))
      ].join('\n');

      // Download CSV
      const blob = new Blob([csvContent], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leave_summary_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);

      toast({
        title: "Success",
        description: "Leave summary report downloaded successfully",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to generate leave report",
        variant: "destructive",
      });
    } finally {
      setGeneratingReport(null);
    }
  };

  const generatePayrollReport = () => {
    setGeneratingReport('payroll');
    try {
      // Create CSV content
      const headers = ['Employee ID', 'Name', 'Month', 'Year', 'Basic Salary', 'Gross Salary', 'Total Deductions', 'Net Salary', 'Status'];
      const rows = payrolls.map((payroll: any) => {
        const employee = employees.find(e => e.id === payroll.userId);
        const employeeName = employee ? `${employee.firstName} ${employee.lastName}` : 'Unknown';
        
        return [
          employee?.id || '-',
          employeeName,
          payroll.month,
          payroll.year,
          payroll.basicSalary,
          payroll.grossSalary,
          payroll.totalDeductions,
          payroll.netSalary,
          payroll.status
        ];
      });

      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.join(','))
      ].join('\n');

      // Download CSV
      const blob = new Blob([csvContent], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `payroll_report_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);

      toast({
        title: "Success",
        description: "Payroll report downloaded successfully",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to generate payroll report",
        variant: "destructive",
      });
    } finally {
      setGeneratingReport(null);
    }
  };

  const generateReimbursementReport = () => {
    setGeneratingReport('reimbursement');
    try {
      // Create CSV content
      const headers = ['Employee ID', 'Name', 'Date', 'Category', 'Amount', 'Status', 'Manager Comments', 'Accountant Comments'];
      const rows = reimbursements.map((reimb: any) => {
        const employee = employees.find(e => e.id === reimb.userId);
        const employeeName = employee ? `${employee.firstName} ${employee.lastName}` : 'Unknown';
        
        return [
          employee?.id || '-',
          employeeName,
          reimb.date,
          `"${reimb.category?.replace(/"/g, '""') || '-'}"`,
          reimb.amount,
          reimb.status,
          `"${reimb.managerComments?.replace(/"/g, '""') || '-'}"`,
          `"${reimb.accountantComments?.replace(/"/g, '""') || '-'}"`
        ];
      });

      const csvContent = [
        headers.join(','),
        ...rows.map(row => row.join(','))
      ].join('\n');

      // Download CSV
      const blob = new Blob([csvContent], { type: 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `reimbursement_report_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      window.URL.revokeObjectURL(url);

      toast({
        title: "Success",
        description: "Reimbursement report downloaded successfully",
      });
    } catch (error) {
      toast({
        title: "Error",
        description: "Failed to generate reimbursement report",
        variant: "destructive",
      });
    } finally {
      setGeneratingReport(null);
    }
  };

  const reportTypes = [
    {
      title: "Attendance Report",
      description: "Export monthly attendance data for all employees",
      icon: Calendar,
      handler: generateAttendanceReport,
      type: 'attendance',
    },
    {
      title: "Leave Summary",
      description: "View leave utilization and balance reports",
      icon: FileText,
      handler: generateLeaveReport,
      type: 'leave',
    },
    {
      title: "Payroll Report",
      description: "Generate salary summaries and payroll statements",
      icon: Users,
      handler: generatePayrollReport,
      type: 'payroll',
    },
    {
      title: "Reimbursement Report",
      description: "Track expense claims and reimbursement status",
      icon: FileText,
      handler: generateReimbursementReport,
      type: 'reimbursement',
    },
  ];

  // All authenticated users can access reports (filtered by role)
  if (!user) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-semibold mb-1">Reports</h1>
          <p className="text-muted-foreground">
            Please log in to access reports.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold mb-1">Reports</h1>
        <p className="text-muted-foreground">
          {user?.accessLevel === 'Admin' 
            ? 'Generate and download comprehensive reports for all employees'
            : 'Generate and download your personal reports'}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {reportTypes.map((report) => (
          <Card key={report.title}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <report.icon className="h-5 w-5" />
                {report.title}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {report.description}
              </p>
              <Button 
                className="w-full" 
                onClick={report.handler}
                disabled={generatingReport !== null}
                data-testid={`button-${report.title.toLowerCase().replace(/\s+/g, '-')}`}
              >
                <Download className="h-4 w-4 mr-2" />
                {generatingReport === report.type ? "Generating..." : "Generate Report"}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
