"use client";

import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";

interface SalesOrderSummary {
  id: string;
  title: string | null;
  partnerId: string;
  orderDate?: string | null;
  totalAmount: number;
}

interface SalesOrderPickerModalProps {
  onClose: () => void;
  onSelect: (orderId: string) => void;
}

// Item7残課題6 Phase B: 出荷指示/出庫画面側から直接、受注を検索して選ぶための入口。
// QuotePickerModal.tsxと同系統だが、ここでは受注IDを選ぶだけの1ステップ構成
// (選択後の出荷対象の自動投入は、既存の?fromSalesOrderId=prefillロジックをそのまま使う)
// BUG-162: 一覧は受注日の新しい順に20件ずつ。番号または件名で検索する
export function SalesOrderPickerModal({
  onClose,
  onSelect,
}: SalesOrderPickerModalProps) {
  const picker = useDocumentPicker<SalesOrderSummary>({
    listUrl: "/api/sales-orders?status=APPROVED",
    sortBy: "orderDate",
  });

  return (
    <Modal title="📋 受注から選ぶ" size="2xl" onClose={onClose}>
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<SalesOrderSummary>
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
