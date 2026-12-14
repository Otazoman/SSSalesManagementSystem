"use client";

import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";

interface PurchaseOrderSummary {
  id: string;
  title: string | null;
  partnerId: string | null;
  orderDate?: string | null;
  totalAmount: number;
}

interface PurchaseOrderPickerModalProps {
  onClose: () => void;
  onSelect: (orderId: string) => void;
}

// Item9: 入荷指示画面側から直接、発注を検索して選ぶための入口。
// SalesOrderPickerModal.tsxと同系統(受注→出荷指示と対称)。ここでは発注IDを選ぶだけの1ステップ構成
// (選択後の入荷対象の自動投入は、?fromPurchaseOrderId=prefillロジックをそのまま使う)
// BUG-162: 一覧は発注日の新しい順に20件ずつ。番号または件名で検索する
export function PurchaseOrderPickerModal({
  onClose,
  onSelect,
}: PurchaseOrderPickerModalProps) {
  const picker = useDocumentPicker<PurchaseOrderSummary>({
    listUrl: "/api/purchase-orders?status=APPROVED",
    sortBy: "orderDate",
  });

  return (
    <Modal title="📦 発注から選ぶ" size="2xl" onClose={onClose}>
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<PurchaseOrderSummary>
          items={picker.items}
          toRow={(order) => ({
            id: order.id,
            title: order.title,
            partnerId: order.partnerId,
            date: order.orderDate ?? null,
            amount: order.totalAmount,
          })}
          onSelect={(order) => onSelect(order.id)}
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
