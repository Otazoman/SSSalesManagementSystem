"use client";

import { DocumentSinglePickerModal } from "../../../_shared/ui/DocumentSinglePickerModal";
import type { SalesInvoiceRecord } from "../_types";

// BUG-162: 対象の元の売上を一覧から選ぶ。同じ取引先の承認済みの通常売上を、日付の新しい順に20件ずつ、番号・件名で探せる。
interface OriginalInvoicePickerModalProps {
  partnerId: string;
  onClose: () => void;
  onSelect: (invoiceId: string) => void;
}

export function OriginalInvoicePickerModal({ partnerId, onClose, onSelect }: OriginalInvoicePickerModalProps) {
  const listUrl = `/api/sales-invoices?partnerId=${encodeURIComponent(partnerId)}&documentType=SALE&status=APPROVED`;
  return (
    <DocumentSinglePickerModal<SalesInvoiceRecord>
      title="対象の元の売上を選ぶ"
      listUrl={listUrl}
      sortBy="invoiceDate"
      toRow={(invoice) => ({
        id: invoice.id,
        title: invoice.title ?? null,
        partnerId: invoice.partnerId ?? null,
        date: invoice.invoiceDate ? String(invoice.invoiceDate).split("T")[0] : null,
        amount: invoice.totalAmount ?? null,
      })}
      onSelect={(invoice) => onSelect(invoice.id)}
      onClose={onClose}
    />
  );
}
