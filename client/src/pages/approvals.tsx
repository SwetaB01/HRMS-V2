import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Check, X, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Reimbursement, ReimbursementType } from "@shared/schema";

export default function Approvals() {
  const [selectedLeave, setSelectedLeave] = useState<any>(null);
  const [selectedAttendance, setSelectedAttendance] = useState<any>(null);
  const [selectedReimbursement, setSelectedReimbursement] = useState<any>(null);
  const [isApproveDialogOpen, setIsApproveDialogOpen] = useState(false);
  const [isRejectDialogOpen, setIsRejectDialogOpen] = useState(false);
  const [isAttendanceApproveDialogOpen, setIsAttendanceApproveDialogOpen] = useState(false);
  const [isAttendanceRejectDialogOpen, setIsAttendanceRejectDialogOpen] = useState(false);
  const [isReimbApproveDialogOpen, setIsReimbApproveDialogOpen] = useState(false);
  const [isReimbRejectDialogOpen, setIsReimbRejectDialogOpen] = useState(false);
  const [comments, setComments] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [viewAttachment, setViewAttachment] = useState<string | null>(null); // State for viewing attachment

  const { data: currentUser } = useQuery<any>({
    queryKey: ["/api/auth/me"],
  });

  const { data: pendingLeaves, isLoading } = useQuery<any[]>({
    queryKey: ["/api/approvals/leaves"],
    enabled: currentUser?.accessLevel === 'Manager' || currentUser?.accessLevel === 'Admin',
  });

  const { data: allAttendance, isLoading: isLoadingAttendance } = useQuery<any[]>({
    queryKey: ["/api/attendance"],
    enabled: currentUser?.accessLevel === 'Manager' || currentUser?.accessLevel === 'Admin',
  });

  const { data: employees } = useQuery<any[]>({
    queryKey: ["/api/employees"],
    enabled: currentUser?.accessLevel !== 'Employee',
  });

  // Filter attendance records for the current manager
  const pendingAttendance = allAttendance?.filter(att => {
    // Show all for Admin
    if (currentUser?.accessLevel === 'Admin') {
      return true;
    }

    // For managers, show only attendance from their subordinates
    if (currentUser?.accessLevel === 'Manager') {
      const employee = employees?.find(emp => emp.id === att.userId);
      return employee?.managerId === currentUser?.id;
    }

    return false;
  }) || [];

  const { data: reimbursements = [], isLoading: isLoadingReimbursements } = useQuery<Reimbursement[]>({
    queryKey: ["/api/reimbursements"],
    enabled: !!currentUser,
  });

  // Filter pending reimbursements based on user role
  const pendingReimbursements = reimbursements?.filter(r => {
    // Never show user's own reimbursements in approvals
    if (r.userId === currentUser?.id) {
      return false;
    }

    if (currentUser?.accessLevel === 'Accountant') {
      // Accountants see only manager approved ones
      return r.status === 'Manager Approved';
    } else if (currentUser?.accessLevel === 'Admin') {
      // Admins see all pending and manager approved
      return r.status === 'Pending' || r.status === 'Manager Approved';
    } else if (currentUser?.accessLevel === 'Manager') {
      // Managers see only pending ones assigned to them
      return r.status === 'Pending' && r.managerId === currentUser?.id;
    }
    return false;
  }) || [];


  const { data: leaveTypes } = useQuery<any[]>({
    queryKey: ["/api/leave-types"],
  });

  const { data: reimbursementTypes } = useQuery<ReimbursementType[]>({
    queryKey: ["/api/reimbursement-types"],
  });

  const getLeaveTypeName = (leaveTypeId: string | null) => {
    if (!leaveTypeId || !leaveTypes) return leaveTypeId;
    const leaveType = leaveTypes.find(lt => lt.id === leaveTypeId);
    return leaveType ? leaveType.name : leaveTypeId;
  };

  const getEmployeeName = (userId: string) => {
    if (currentUser && currentUser.id === userId) {
      return `${currentUser.firstName} ${currentUser.lastName}`;
    }

    if (!employees || employees.length === 0) {
      return "Employee";
    }

    const employee = employees.find(emp => emp.id === userId);
    if (!employee) {
      return "Employee";
    }

    return `${employee.firstName} ${employee.lastName}`;
  };

  const handleApproveLeave = async () => {
    if (!selectedLeave) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/leaves/${selectedLeave.id}/approve`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to approve leave");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/approvals/leaves"] });
      queryClient.invalidateQueries({ queryKey: ["/api/leaves"] });
      setIsApproveDialogOpen(false);
      setComments("");
      setSelectedLeave(null);
      alert('Leave approved successfully!');
    } catch (error: any) {
      console.error('Failed to approve leave:', error);
      alert(error.message || 'Failed to approve leave. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectLeave = async () => {
    if (!selectedLeave || !comments.trim()) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/leaves/${selectedLeave.id}/reject`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to reject leave");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/approvals/leaves"] });
      queryClient.invalidateQueries({ queryKey: ["/api/leaves"] });
      setIsRejectDialogOpen(false);
      setComments("");
      setSelectedLeave(null);
      alert('Leave rejected successfully!');
    } catch (error: any) {
      console.error('Failed to reject leave:', error);
      alert(error.message || 'Failed to reject leave. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApproveAttendance = async () => {
    if (!selectedAttendance) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/attendance/${selectedAttendance.id}/regularize/approve`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to approve regularization");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/attendance"] });
      setIsAttendanceApproveDialogOpen(false);
      setComments("");
      setSelectedAttendance(null);
      alert('Attendance regularization approved successfully!');
    } catch (error: any) {
      console.error('Failed to approve regularization:', error);
      alert(error.message || 'Failed to approve regularization. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectAttendance = async () => {
    if (!selectedAttendance || !comments.trim()) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/attendance/${selectedAttendance.id}/regularize/reject`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to reject regularization");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/attendance"] });
      setIsAttendanceRejectDialogOpen(false);
      setComments("");
      setSelectedAttendance(null);
      alert('Attendance regularization rejected successfully!');
    } catch (error: any) {
      console.error('Failed to reject regularization:', error);
      alert(error.message || 'Failed to reject regularization. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApproveReimbursement = async (isManagerApproval: boolean) => {
    if (!selectedReimbursement) return;

    // Check if attachment exists
    if (!selectedReimbursement.attachment) {
      alert('Cannot approve: No attachment found. Employee must upload a bill/receipt first.');
      return;
    }

    setIsSubmitting(true);
    try {
      const endpoint = isManagerApproval
        ? `/api/reimbursements/${selectedReimbursement.id}/approve-manager`
        : `/api/reimbursements/${selectedReimbursement.id}/approve-accountant`;

      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to approve reimbursement");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/reimbursements"] });
      setIsReimbApproveDialogOpen(false);
      setComments("");
      setSelectedReimbursement(null);
      alert('Reimbursement approved successfully!');
    } catch (error: any) {
      console.error('Failed to approve reimbursement:', error);
      alert(error.message || 'Failed to approve reimbursement. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectReimbursement = async () => {
    if (!selectedReimbursement || !comments.trim()) return;

    // Check if attachment exists
    if (!selectedReimbursement.attachment) {
      alert('Cannot reject: No attachment found. Employee must upload a bill/receipt first.');
      return;
    }

    setIsSubmitting(true);
    try {
      // Determine the correct rejection endpoint based on the current status or user role
      let endpoint;
      if (currentUser?.accessLevel === 'Manager') {
        endpoint = `/api/reimbursements/${selectedReimbursement.id}/reject-manager`;
      } else if (currentUser?.accessLevel === 'Accountant') {
        endpoint = `/api/reimbursements/${selectedReimbursement.id}/reject-accountant`;
      } else {
        // Fallback or error if role is not defined for rejection
        throw new Error("Unauthorized to reject reimbursement.");
      }

      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ comments }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || "Failed to reject reimbursement");
      }

      queryClient.invalidateQueries({ queryKey: ["/api/reimbursements"] });
      setIsReimbRejectDialogOpen(false);
      setComments("");
      setSelectedReimbursement(null);
      alert('Reimbursement rejected successfully!');
    } catch (error: any) {
      console.error('Failed to reject reimbursement:', error);
      alert(error.message || 'Failed to reject reimbursement. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getReimbursementTypeName = (typeId: string) => {
    const type = reimbursementTypes?.find(t => t.id === typeId);
    return type?.name || typeId;
  };

  const getReimbursementStatusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive"> = {
      "Pending": "secondary",
      "Manager Approved": "default",
      "Approved by Accountant": "default",
      "Rejected by Manager": "destructive",
      "Rejected by Accountant": "destructive",
    };
    return <Badge variant={variants[status] || "secondary"}>{status}</Badge>;
  };

  const getStatusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive"> = {
      "Open": "secondary",
      "Pending": "secondary",
      "Manager Approved": "default",
      "Approved": "default",
      "Rejected": "destructive",
    };
    return <Badge variant={variants[status] || "secondary"}>{status}</Badge>;
  };

  // Filter pending regularizations - only show if employees data is loaded
  const pendingRegularizations = (allAttendance && employees) ? allAttendance.filter(att => {
    // Must have regularization requested and be pending
    if (!att.regularizationRequested || att.regularizationStatus !== 'Pending') {
      return false;
    }

    // Never show user's own regularizations in approvals
    if (att.userId === currentUser?.id) {
      return false;
    }

    // Show all pending regularizations for Admin (regardless of who they are assigned to)
    if (currentUser?.accessLevel === 'Admin') {
      return true;
    }

    // For managers, show regularizations assigned to them
    if (currentUser?.accessLevel === 'Manager') {
      console.log('Checking regularization:', {
        attendanceId: att.id,
        userId: att.userId,
        regularizationApprovedBy: att.regularizationApprovedBy,
        currentUserId: currentUser?.id,
        matches: att.regularizationApprovedBy === currentUser?.id
      });

      // Primary check: regularization assigned to this manager
      if (att.regularizationApprovedBy === currentUser?.id) {
        console.log('Regularization matches current manager - including');
        return true;
      }

      // Secondary check: employee is in the same department (fallback for old records)
      const employee = employees.find(emp => emp.id === att.userId);
      if (employee && currentUser.departmentId && employee.departmentId === currentUser.departmentId) {
        console.log('Regularization from same department - including');
        return true;
      }
    }

    return false;
  }) : [];

  console.log('Pending regularizations filtered:', {
    total: allAttendance?.length || 0,
    pending: pendingRegularizations.length,
    currentUser: currentUser?.id,
    accessLevel: currentUser?.accessLevel
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-semibold mb-1">Approvals</h1>
          <p className="text-muted-foreground">
            Review and approve pending leave requests, attendance regularizations, and reimbursements
          </p>
        </div>
      </div>

      <Tabs defaultValue="leaves" className="space-y-4">
        <TabsList>
          <TabsTrigger value="leaves">
            Leave Requests ({pendingLeaves?.length || 0})
          </TabsTrigger>
          <TabsTrigger value="attendance">
            Attendance Regularizations ({pendingRegularizations.length})
          </TabsTrigger>
          <TabsTrigger value="reimbursements">
            Reimbursements ({pendingReimbursements.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="leaves" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Pending Leave Applications</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border rounded-md">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Leave Type</TableHead>
                      <TableHead>From Date</TableHead>
                      <TableHead>To Date</TableHead>
                      <TableHead>Days</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      <>
                        {[1, 2, 3, 4, 5].map((i) => (
                          <TableRow key={i}>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-12" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-5 w-20 rounded-full" /></TableCell>
                            <TableCell><Skeleton className="h-8 w-24" /></TableCell>
                          </TableRow>
                        ))}
                      </>
                    ) : pendingLeaves && pendingLeaves.length > 0 ? (
                      pendingLeaves.map((leave) => (
                        <TableRow key={leave.id}>
                          <TableCell>{getEmployeeName(leave.userId)}</TableCell>
                          <TableCell>{getLeaveTypeName(leave.leaveTypeId)}</TableCell>
                          <TableCell>{leave.fromDate}</TableCell>
                          <TableCell>{leave.toDate}</TableCell>
                          <TableCell>{leave.halfDay ? '0.5' : '1'}</TableCell>
                          <TableCell className="max-w-xs truncate">{leave.reason}</TableCell>
                          <TableCell>{getStatusBadge(leave.status)}</TableCell>
                          <TableCell>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() => {
                                  setSelectedLeave(leave);
                                  setIsApproveDialogOpen(true);
                                }}
                              >
                                <Check className="h-4 w-4 mr-1" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  setSelectedLeave(leave);
                                  setIsRejectDialogOpen(true);
                                }}
                              >
                                <X className="h-4 w-4 mr-1" />
                                Reject
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                          No pending leave applications
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="attendance" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Pending Attendance Regularizations</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border rounded-md">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Check In</TableHead>
                      <TableHead>Check Out</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoadingAttendance ? (
                      <>
                        {[1, 2, 3, 4, 5].map((i) => (
                          <TableRow key={i}>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-5 w-20 rounded-full" /></TableCell>
                            <TableCell><Skeleton className="h-8 w-24" /></TableCell>
                          </TableRow>
                        ))}
                      </>
                    ) : pendingRegularizations.length > 0 ? (
                      pendingRegularizations.map((attendance) => (
                        <TableRow key={attendance.id}>
                          <TableCell>{getEmployeeName(attendance.userId)}</TableCell>
                          <TableCell>{attendance.attendanceDate}</TableCell>
                          <TableCell>{attendance.checkIn ? new Date(attendance.checkIn).toLocaleTimeString() : '-'}</TableCell>
                          <TableCell>{attendance.checkOut ? new Date(attendance.checkOut).toLocaleTimeString() : '-'}</TableCell>
                          <TableCell className="max-w-xs truncate">{attendance.regularizationReason}</TableCell>
                          <TableCell>{getStatusBadge(attendance.regularizationStatus)}</TableCell>
                          <TableCell>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() => {
                                  setSelectedAttendance(attendance);
                                  setIsAttendanceApproveDialogOpen(true);
                                }}
                              >
                                <Check className="h-4 w-4 mr-1" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  setSelectedAttendance(attendance);
                                  setIsAttendanceRejectDialogOpen(true);
                                }}
                              >
                                <X className="h-4 w-4 mr-1" />
                                Reject
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                          No pending attendance regularizations
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="reimbursements" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Pending Reimbursements ({pendingReimbursements.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border rounded-md">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Amount</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Attachment</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoadingReimbursements ? (
                      <>
                        {[1, 2, 3, 4, 5].map((i) => (
                          <TableRow key={i}>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-24" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                            <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                            <TableCell><Skeleton className="h-5 w-20 rounded-full" /></TableCell>
                            <TableCell><Skeleton className="h-8 w-24" /></TableCell>
                          </TableRow>
                        ))}
                      </>
                    ) : pendingReimbursements.length > 0 ? (
                      pendingReimbursements.map((reimb) => (
                        <TableRow key={reimb.id}>
                          <TableCell>{getEmployeeName(reimb.userId)}</TableCell>
                          <TableCell>{getReimbursementTypeName(reimb.reimbursementTypeId)}</TableCell>
                          <TableCell>{reimb.date}</TableCell>
                          <TableCell>₹{reimb.amount}</TableCell>
                          <TableCell className="max-w-xs truncate">{reimb.description}</TableCell>
                          <TableCell>
                            {reimb.attachment ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setViewAttachment(reimb.attachment)}
                              >
                                <Eye className="h-4 w-4 mr-1" />
                                View
                              </Button>
                            ) : (
                              <span className="text-red-600">No attachment</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="default"
                                onClick={() => {
                                  setSelectedReimbursement(reimb);
                                  setIsReimbApproveDialogOpen(true);
                                }}
                                disabled={!reimb.attachment}
                              >
                                <Check className="h-4 w-4 mr-1" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  setSelectedReimbursement(reimb);
                                  setIsReimbRejectDialogOpen(true);
                                }}
                                disabled={!reimb.attachment}
                              >
                                <X className="h-4 w-4 mr-1" />
                                Reject
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                          No pending reimbursements
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Leave Approve Dialog */}
      <Dialog open={isApproveDialogOpen} onOpenChange={setIsApproveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve Leave Application</DialogTitle>
            <DialogDescription>
              Add optional comments for the employee
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Comments (optional)"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsApproveDialogOpen(false);
                  setComments("");
                  setSelectedLeave(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button onClick={handleApproveLeave} disabled={isSubmitting}>
                {isSubmitting ? "Approving..." : "Approve"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Leave Reject Dialog */}
      <Dialog open={isRejectDialogOpen} onOpenChange={setIsRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Leave Application</DialogTitle>
            <DialogDescription>
              Please provide a reason for rejection
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Reason for rejection *"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              required
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsRejectDialogOpen(false);
                  setComments("");
                  setSelectedLeave(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRejectLeave}
                disabled={isSubmitting || !comments.trim()}
              >
                {isSubmitting ? "Rejecting..." : "Reject"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Attendance Approve Dialog */}
      <Dialog open={isAttendanceApproveDialogOpen} onOpenChange={setIsAttendanceApproveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve Attendance Regularization</DialogTitle>
            <DialogDescription>
              Add optional comments for the employee
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Comments (optional)"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsAttendanceApproveDialogOpen(false);
                  setComments("");
                  setSelectedAttendance(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button onClick={handleApproveAttendance} disabled={isSubmitting}>
                {isSubmitting ? "Approving..." : "Approve"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Attendance Reject Dialog */}
      <Dialog open={isAttendanceRejectDialogOpen} onOpenChange={setIsAttendanceRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Attendance Regularization</DialogTitle>
            <DialogDescription>
              Please provide a reason for rejection
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Reason for rejection *"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              required
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsAttendanceRejectDialogOpen(false);
                  setComments("");
                  setSelectedAttendance(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRejectAttendance}
                disabled={isSubmitting || !comments.trim()}
              >
                {isSubmitting ? "Rejecting..." : "Reject"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reimbursement Approve Dialog */}
      <Dialog open={isReimbApproveDialogOpen} onOpenChange={setIsReimbApproveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Approve Reimbursement</DialogTitle>
            <DialogDescription>
              Add optional comments for the employee
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Comments (optional)"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsReimbApproveDialogOpen(false);
                  setComments("");
                  setSelectedReimbursement(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                onClick={() => handleApproveReimbursement(currentUser?.accessLevel === 'Manager')}
                disabled={isSubmitting}
              >
                {isSubmitting ? "Approving..." : "Approve"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reimbursement Reject Dialog */}
      <Dialog open={isReimbRejectDialogOpen} onOpenChange={setIsReimbRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Reimbursement</DialogTitle>
            <DialogDescription>
              Please provide a reason for rejection
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              placeholder="Reason for rejection *"
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              required
            />
            <div className="flex justify-end gap-4">
              <Button
                variant="outline"
                onClick={() => {
                  setIsReimbRejectDialogOpen(false);
                  setComments("");
                  setSelectedReimbursement(null);
                }}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRejectReimbursement}
                disabled={isSubmitting || !comments.trim()}
              >
                {isSubmitting ? "Rejecting..." : "Reject"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Attachment Preview Dialog */}
      <Dialog open={!!viewAttachment} onOpenChange={(isOpen) => !isOpen && setViewAttachment(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Attachment Preview</DialogTitle>
          </DialogHeader>
          <div className="flex justify-center items-center">
            {viewAttachment ? (
              viewAttachment.endsWith('.pdf') ? (
                <iframe
                  src={`/api/attachments/${viewAttachment}`}
                  className="w-full h-[600px] border rounded"
                  title="PDF Preview"
                />
              ) : (
                <img
                  src={`/api/attachments/${viewAttachment}`}
                  alt="Attachment Preview"
                  className="max-w-full max-h-[70vh] object-contain"
                />
              )
            ) : (
              <p>No attachment available.</p>
            )}
          </div>
          <div className="flex justify-end pt-4">
            <Button variant="outline" onClick={() => setViewAttachment(null)}>Close</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}