"use client";

import { DocumentSinglePickerModal } from "../../../_shared/ui/DocumentSinglePickerModal";
import { getInstructionStatus } from "../../../_shared/status/approval-result-status";

interface ReceiptInstructionSummary {
  id: string;
  partnerId: string;
  status: string;
  warehouseId: string;
  orderId: string | null;
  instructedReceiveDate?: string | null;
}

interface ReceiptInstructionPickerModalProps {
  onClose: () => void;
  onSelect: (instructionId: string) => void;
  /** 選んだ指示を消込に使えるかを確かめる。使えない時は理由を返す(モーダルに出す) */
  validate?: (instruction: ReceiptInstructionSummary) => string | null;
}

// BUG-162: 入庫の「消込対象の入荷指示」を一覧から選ぶ。一覧は番号で探し、日付の新しい順に20件ずつ。
// 行には元の発注番号と取引先名を出す。一覧は状態で絞れないため、状態は行の補足に出し、消込に使えない指示は選ばせない。
const USABLE_STATUSES = ["APPROVED", "PARTIALLY_FULFILLED"];

export function ReceiptInstructionPickerModal({ onClose, onSelect, validate }: ReceiptInstructionPickerModalProps) {
  return (
    <DocumentSinglePickerModal<ReceiptInstructionSummary>
      title="📋 消込対象の入荷指示を選ぶ"
      listUrl="/api/receipt-instructions"
      sortBy="instructedReceiveDate"
      toRow={(instruction) => ({
        id: instruction.id,
        partnerId: instruction.partnerId,
        date: instruction.instructedReceiveDate ?? null,
        note: [
          instruction.orderId ? `発注 ${instruction.orderId}` : null,
          getInstructionStatus(instruction.status).label,
        ]
          .filter(Boolean)
          .join(" ・ "),
      })}
      validate={(instruction) => {
        const message = validate?.(instruction) ?? null;
        if (message) return message;
        if (!USABLE_STATUSES.includes(instruction.status)) {
          return "この入荷指示は消込に使えません(発行済み・一部実績反映の指示を選んでください)";
        }
        return null;
      }}
      onSelect={(instruction) => onSelect(instruction.id)}
      onClose={onClose}
    />
  );
}
