"use client";

import { Modal } from "../../../_shared/ui/Modal";
import { DocumentPickerList } from "../../../_shared/ui/DocumentPickerList";
import { useDocumentPicker } from "../../../_shared/hooks/use-document-picker";
import { getDocumentLifecycleStatus } from "../../../_shared/status";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { formatJstDate } from "shared/date/jst-date";
import { DealQuoteRef } from "../_types";

// 商談に紐づける見積を一覧から選ぶ。複数を選べるので、選ぶと閉じずに選択が切り替わる(選択済みの行を選ぶと外れる)。
// 同じ取引先の見積だけを出す(状態では絞らない。下書きも選べる)。
interface QuoteItem {
  id: string;
  title: string | null;
  status: string;
  quoteDate?: string | null;
  totalAmount: number;
}

// 見積一覧の日付(ISO 文字列)を、商談が持つ形(日本時間の YYYY-MM-DD)にする
export const toDealQuoteRef = (quote: QuoteItem): DealQuoteRef => ({
  id: quote.id,
  title: quote.title ?? null,
  status: quote.status,
  quoteDate: quote.quoteDate ? formatJstDate(new Date(quote.quoteDate)) : null,
  totalAmount: quote.totalAmount,
});

interface DealQuotePickerModalProps {
  partnerId: string;
  selectedIds: string[];
  onToggle: (quote: DealQuoteRef) => void;
  onClose: () => void;
}

export function DealQuotePickerModal({ partnerId, selectedIds, onToggle, onClose }: DealQuotePickerModalProps) {
  const { user } = usePermissionContext();
  const listUrl = `/api/quotes?partnerId=${encodeURIComponent(partnerId)}`;
  const picker = useDocumentPicker<QuoteItem>({ listUrl, sortBy: "quoteDate" });
  // 見積一覧と同じ表示(承認機能が無効の時は APPROVED を「確定」と出す)
  const statusLabel = (status: string) =>
    getDocumentLifecycleStatus(status, { approvalEnabled: user?.isQuoteWfEnabled }).label;

  return (
    <Modal title="紐づける見積を選ぶ(複数可)" size="2xl" onClose={onClose}>
      <div className="flex-1 overflow-y-auto">
        <DocumentPickerList<QuoteItem>
          description={<p className="text-xs text-slate-700">選んだ見積は紐づけ済みになります。もう一度選ぶと外れます。</p>}
          items={picker.items}
          toRow={(quote) => ({
            id: quote.id,
            title: quote.title ?? null,
            date: quote.quoteDate ?? null,
            amount: quote.totalAmount,
            note: [statusLabel(quote.status), selectedIds.includes(quote.id) ? "(選択済み)" : null]
              .filter(Boolean)
              .join(" ・ "),
          })}
          onSelect={(quote) => onToggle(toDealQuoteRef(quote))}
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
