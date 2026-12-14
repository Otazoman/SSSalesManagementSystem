"use client";

import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList, type PickerRow } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";

// BUG-162: 対象検収(入庫)を一覧から選ぶ。複数を選べるので、選ぶと閉じずに選択が切り替わる(選択済みの行を選ぶと外れる)。
interface ReceiptItem {
  id: string;
  receivedDate?: string | null;
  orderId?: string | null;
  supplierInvoiceNumber?: string | null;
  partnerId?: string | null;
}

// 検収の補足(元の発注番号・仕入先の請求書番号)
const receiptNotes = (receipt: ReceiptItem) => [
  receipt.orderId ? `発注 ${receipt.orderId}` : null,
  receipt.supplierInvoiceNumber ? `請求書番号 ${receipt.supplierInvoiceNumber}` : null,
];

interface PurchaseRecognitionReceiptPickerModalProps {
  partnerId: string;
  selectedIds: string[];
  onToggle: (row: PickerRow) => void;
  onClose: () => void;
}

export function PurchaseRecognitionReceiptPickerModal({
  partnerId,
  selectedIds,
  onToggle,
  onClose,
}: PurchaseRecognitionReceiptPickerModalProps) {
  const listUrl = `/api/stock-receipts?partnerId=${encodeURIComponent(partnerId)}&status=APPROVED`;
  const picker = useDocumentPicker<ReceiptItem>({ listUrl, sortBy: "receivedDate" });

  return (
    <Modal title="対象検収を選ぶ(複数可)" size="2xl" onClose={onClose}>
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<ReceiptItem>
          description={<p className="text-xs text-slate-700">選んだ検収は選択済みになります。もう一度選ぶと外れます。</p>}
          items={picker.items}
          toRow={(receipt) => ({
            id: receipt.id,
            partnerId: receipt.partnerId ?? null,
            date: receipt.receivedDate ? String(receipt.receivedDate).split("T")[0] : null,
            note: [
              ...receiptNotes(receipt),
              selectedIds.includes(receipt.id) ? "(選択済み)" : null,
            ]
              .filter(Boolean)
              .join(" ・ ") || null,
          })}
          onSelect={(receipt) =>
            onToggle({
              id: receipt.id,
              partnerId: receipt.partnerId ?? null,
              date: receipt.receivedDate ? String(receipt.receivedDate).split("T")[0] : null,
              note: receiptNotes(receipt).filter(Boolean).join(" ・ ") || null,
            })
          }
          keyword={picker.keyword}
          onKeywordChange={picker.setKeyword}
          loading={picker.loading}
          error={picker.error}
          page={picker.page}
          totalPages={picker.totalPages}
          total={picker.total}
          onPageChange={picker.setPage}
        />
      </div>
    </Modal>
  );
}
