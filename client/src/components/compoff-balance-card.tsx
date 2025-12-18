
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar, Clock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

export function CompOffBalanceCard() {
  const { data: compOffData, isLoading } = useQuery<{ balance: number }>({
    queryKey: ["/api/compoff/balance"],
  });

  const { data: compOffLedger } = useQuery<any[]>({
    queryKey: ["/api/compoff/ledger"],
  });

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-1 space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">Comp Off</CardTitle>
          <Clock className="h-4 w-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-8 w-16 mb-2" />
          <Skeleton className="h-4 w-32" />
        </CardContent>
      </Card>
    );
  }

  const balance = compOffData?.balance || 0;

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Card className="cursor-pointer hover:bg-accent/50 transition-colors">
          <CardHeader className="flex flex-row items-center justify-between gap-1 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Comp Off</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{balance}</div>
            <p className="text-xs text-muted-foreground">
              Available (click for details)
            </p>
          </CardContent>
        </Card>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Comp Off Ledger</DialogTitle>
        </DialogHeader>
        <div className="border rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Earned Date</TableHead>
                <TableHead>Expiry Date</TableHead>
                <TableHead>Days Granted</TableHead>
                <TableHead>Days Used</TableHead>
                <TableHead>Available</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {compOffLedger && compOffLedger.length > 0 ? (
                compOffLedger.map((record) => {
                  const available = parseFloat(record.compOffDays) - parseFloat(record.usedDays || "0");
                  return (
                    <TableRow key={record.id}>
                      <TableCell>{record.earnedDate}</TableCell>
                      <TableCell>{record.expiryDate}</TableCell>
                      <TableCell>{record.compOffDays}</TableCell>
                      <TableCell>{record.usedDays || "0"}</TableCell>
                      <TableCell className="font-medium">{available.toFixed(1)}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            record.status === "Active"
                              ? "default"
                              : record.status === "Expired"
                              ? "destructive"
                              : "secondary"
                          }
                        >
                          {record.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    No Comp Off records found
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
