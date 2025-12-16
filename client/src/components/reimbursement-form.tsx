import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { queryClient } from "@/lib/queryClient";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import type { ReimbursementType } from "@shared/schema";

const reimbursementFormSchema = z.object({
  reimbursementTypeId: z.string().min(1, "Please select a reimbursement type"),
  date: z.string().min(1, "Date is required"),
  amount: z.string().min(1, "Amount is required"),
  category: z.string().min(1, "Description is required"),
  attachment: z.string().optional(),
});

type ReimbursementFormData = z.infer<typeof reimbursementFormSchema>;

interface ReimbursementFormProps {
  onSuccess: () => void;
}

export function ReimbursementForm({ onSuccess }: ReimbursementFormProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const { data: reimbursementTypes, isLoading: isLoadingTypes, error: typesError } = useQuery<ReimbursementType[]>({
    queryKey: ["/api/reimbursement-types"],
  });

  console.log('Reimbursement types:', { reimbursementTypes, isLoadingTypes, typesError });

  const form = useForm<ReimbursementFormData>({
    resolver: zodResolver(reimbursementFormSchema),
    defaultValues: {
      reimbursementTypeId: "",
      date: "",
      amount: "",
      category: "",
    },
  });

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      const maxSize = 5 * 1024 * 1024; // 5MB
      if (file.size > maxSize) {
        setFileError("File size exceeds 5MB limit.");
        setSelectedFile(null);
        form.setValue("attachment", ""); // Clear attachment field if file is too large
        return;
      }
      setSelectedFile(file);
      setFileError(null);
      form.setValue("attachment", file.name); // Store file name for form value
    } else {
      setSelectedFile(null);
      setFileError(null);
      form.setValue("attachment", ""); // Clear attachment field if no file is selected
    }
  };

  const handleSubmit = async (data: ReimbursementFormData) => {
    if (!selectedFile) {
      setFileError("Attachment is required.");
      return;
    }

    setIsLoading(true);
    try {
      const formData = new FormData();
      formData.append("reimbursementTypeId", data.reimbursementTypeId);
      formData.append("date", data.date);
      formData.append("amount", data.amount);
      formData.append("category", data.category);
      formData.append("status", 'Pending');
      formData.append("managerId", JSON.stringify(null));
      formData.append("accountantId", JSON.stringify(null));
      formData.append("attachment", selectedFile);

      const response = await fetch('/api/reimbursements', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json();
        alert(errorData.message || 'Failed to submit reimbursement claim');
        setIsLoading(false);
        return;
      }

      queryClient.invalidateQueries({ queryKey: ["/api/reimbursements"] });
      onSuccess();
    } catch (error) {
      console.error('Error submitting reimbursement:', error);
      alert('Failed to submit reimbursement claim');
      setIsLoading(false);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="reimbursementTypeId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Expense Category *</FormLabel>
              <Select onValueChange={field.onChange} defaultValue={field.value}>
                <FormControl>
                  <SelectTrigger data-testid="select-reimbursement-type">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {reimbursementTypes && reimbursementTypes.length > 0 ? (
                    reimbursementTypes.map((type) => (
                      <SelectItem key={type.id} value={type.id}>
                        {type.name}
                      </SelectItem>
                    ))
                  ) : (
                    <SelectItem value="no-types" disabled>
                      No reimbursement types available
                    </SelectItem>
                  )}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="date"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Expense Date *</FormLabel>
                <FormControl>
                  <Input type="date" data-testid="input-expense-date" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="amount"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Amount (₹) *</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    data-testid="input-amount"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="category"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Description *</FormLabel>
              <FormControl>
                <Textarea
                  placeholder="Provide details about the expense..."
                  data-testid="textarea-category"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="space-y-2">
          <FormLabel>Receipt/Invoice *</FormLabel>
          <div className="flex items-center gap-2">
            <Input
              type="file"
              accept=".jpg,.jpeg,.png,.pdf"
              onChange={handleFileChange}
              className="cursor-pointer"
            />
            {selectedFile && (
              <div className="flex items-center gap-1 text-sm text-green-600">
                <Paperclip className="h-4 w-4" />
                {selectedFile.name}
              </div>
            )}
          </div>
          {fileError && <p className="text-sm text-destructive">{fileError}</p>}
          <p className="text-xs text-muted-foreground">
            Upload bill/receipt (JPG, PNG, or PDF - Max 5MB)
          </p>
        </div>

        <div className="flex justify-end gap-4">
          <Button
            type="submit"
            disabled={isLoading || !reimbursementTypes || reimbursementTypes.length === 0 || !selectedFile}
            data-testid="button-submit-claim"
          >
            {isLoading ? "Submitting..." : "Submit Claim"}
          </Button>
        </div>
      </form>
    </Form>
  );
}