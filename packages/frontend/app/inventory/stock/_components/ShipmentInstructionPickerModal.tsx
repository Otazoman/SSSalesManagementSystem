"use client";

import { DocumentSinglePickerModal } from "../../../_shared/ui/DocumentSinglePickerModal";
import { getInstructionStatus } from "../../../_shared/status/approval-result-status";

interface ShipmentInstructionSummary {
  id: string;
  partnerId: string;
  status: string;
  warehouseId: string;
  salesOrderId: string | null;
  instructedShipDate?: string | null;
}

interface ShipmentInstructionPickerModalProps {
  onClose: () => void;
  onSelect: (instructionId: string) => void;
  /** 選んだ指示を消込に使えるかを確かめる。使えない時は理由を返す(モーダルに出す) */
  validate?: (instruction: ShipmentInstructionSummary) => string | null;
}

// BUG-162: 出庫の「消込対象の出荷指示」を一覧から選ぶ。一覧は番号で探し、日付の新しい順に20件ずつ。
// 行には元の受注番号と取引先名を出す。状態は行の補足にも出す。
// BUG-165: 一覧は使える状態(USABLE_STATUSES)だけを API に指定して絞る。選択後の validate は、開いている間に状態が変わった時のために残す。
const USABLE_STATUSES = ["APPROVED", "PARTIALLY_FULFILLED"];

export function ShipmentInstructionPickerModal({ onClose, onSelect, validate }: ShipmentInstructionPickerModalProps) {
  return (
    <DocumentSinglePickerModal<ShipmentInstructionSummary>
      title="📋 消込対象の出荷指示を選ぶ"
      listUrl="/api/shipment-instructions"
      sortBy="instructedShipDate"
      status={USABLE_STATUSES.join(",")}
      toRow={(instruction) => ({
        id: instruction.id,
        partnerId: instruction.partnerId,
        date: instruction.instructedShipDate ?? null,
        note: [
          instruction.salesOrderId ? `受注 ${instruction.salesOrderId}` : null,
          getInstructionStatus(instruction.status).label,
        ]
          .filter(Boolean)
          .join(" ・ "),
      })}
      validate={(instruction) => {
        const message = validate?.(instruction) ?? null;
        if (message) return message;
        if (!USABLE_STATUSES.includes(instruction.status)) {
          return "この出荷指示は消込に使えません(発行済み・一部実績反映の指示を選んでください)";
        }
        return null;
      }}
      onSelect={(instruction) => onSelect(instruction.id)}
      onClose={onClose}
    />
  );
}
