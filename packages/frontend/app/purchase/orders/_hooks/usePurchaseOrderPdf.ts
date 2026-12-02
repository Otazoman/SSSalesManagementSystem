import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { PurchaseOrderRecord } from "../_types";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import type { PurchaseOrderForm } from "./usePurchaseOrderForm";

export function usePurchaseOrderPdf({ form }: { form: PurchaseOrderForm }) {
  const { editingId, setIsSubmitting, setError, setMessage, setAttachments } = form;

  const handleGeneratePdf = async () => {
    if (!editingId) return;
    setIsSubmitting(true);
    setError("");
    try {
      const data = await issueReportPdf<{ message?: string }>("/api/purchase-orders", editingId, { defaultErrorMessage: "発注書PDFの生成に失敗しました" });
      setMessage(data.message || "発注書PDFを生成しました");
      const detail = await apiFetch<PurchaseOrderRecord>(`/api/purchase-orders/${editingId}`);
      setAttachments(detail.attachments || []);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    handleGeneratePdf,
  };
}
