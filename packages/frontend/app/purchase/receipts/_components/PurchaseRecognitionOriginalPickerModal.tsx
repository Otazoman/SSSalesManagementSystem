"use client";

import { DocumentSinglePickerModal } from "../../../_shared/ui/DocumentSinglePickerModal";
import type { PurchaseRecognitionRecord } from "../_types";

// BUG-162: 対象の元仕入伝票を一覧から選ぶ。同じ取引先の承認済みの通常仕入を、日付の新しい順に20件ずつ、番号・件名で探せる。
interface PurchaseRecognitionOriginalPickerModalProps {
  partnerId: string;
  onClose: () => void;
  onSelect: (recognitionId: string) => void;
}

export function PurchaseRecognitionOriginalPickerModal({
  partnerId,
  onClose,
  onSelect,
}: PurchaseRecognitionOriginalPickerModalProps) {
  const listUrl = `/api/purchase-recognitions?partnerId=${encodeURIComponent(partnerId)}&documentType=PURCHASE&status=APPROVED`;
  return (
    <DocumentSinglePickerModal<PurchaseRecognitionRecord>
      title="対象の元仕入伝票を選ぶ"
      listUrl={listUrl}
      sortBy="recognitionDate"
      toRow={(recognition) => ({
        id: recognition.id,
        title: recognition.title ?? null,
        partnerId: recognition.partnerId ?? null,
        date: recognition.recognitionDate ? String(recognition.recognitionDate).split("T")[0] : null,
        amount: recognition.totalAmount ?? null,
      })}
      onSelect={(recognition) => onSelect(recognition.id)}
      onClose={onClose}
    />
  );
}
