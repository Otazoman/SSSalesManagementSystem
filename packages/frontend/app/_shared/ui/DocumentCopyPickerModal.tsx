"use client";

import { Modal } from "./Modal";
import { DocumentPickerList } from "./DocumentPickerList";
import { useDocumentPicker } from "../hooks/use-document-picker";

interface CopySourceSummary {
  id: string;
  title?: string | null;
  partnerId?: string | null;
  totalAmount: number;
}

interface DocumentCopyPickerModalProps {
  /** モーダルのタイトル(例: 「📋 過去の受注から作成」) */
  title: string;
  /** 一覧取得APIのパス(例: "/api/sales-orders")。発注の再発注と同じく承認済みのみを対象にする */
  listPath: string;
  /** 一覧の日付の列(例 "orderDate")。日付の新しい順に並べる */
  sortBy: string;
  /** 伝票の呼び名(例: 「受注」)。空のときの文言に使う */
  documentLabel: string;
  onClose: () => void;
  /** 選んだ伝票のID。複写の処理(取得・引き継がない項目の除外)は一覧の「複写」と同じハンドラに任せる */
  onSelect: (id: string) => void;
}

// 新規要望(2026-10-19): 見積・受注のヘッダーから過去の伝票を選んで複写する1ステップのモーダル。
// 伝票を選ぶと丸ごとコピーする(明細の選択はしない)。この時点ではDBに書き込まない
// BUG-162: 一覧は日付の新しい順に20件ずつ読み、番号または件名で検索できる(useDocumentPicker・DocumentPickerList)
export function DocumentCopyPickerModal({
  title,
  listPath,
  sortBy,
  documentLabel,
  onClose,
  onSelect,
}: DocumentCopyPickerModalProps) {
  const picker = useDocumentPicker<CopySourceSummary>({ listUrl: `${listPath}?status=APPROVED`, sortBy });
  const dateOf = (record: CopySourceSummary): string | null => {
    const value = (record as unknown as Record<string, unknown>)[sortBy];
    return typeof value === "string" ? value : null;
  };

  return (
    <Modal title={title} size="2xl" onClose={onClose}>
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<CopySourceSummary>
          description={
            <p className="text-[11px] text-slate-700">
              選んだ{documentLabel}の内容を丸ごとコピーして、新規作成のフォームを開きます。まだ保存はされません。内容を確認・調整してから保存してください。
            </p>
          }
          items={picker.items}
          toRow={(record) => ({
            id: record.id,
            title: record.title ?? null,
            partnerId: record.partnerId,
            date: dateOf(record),
            amount: typeof record.totalAmount === "number" ? record.totalAmount : null,
          })}
          onSelect={(record) => {
            onSelect(record.id);
            onClose();
          }}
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
