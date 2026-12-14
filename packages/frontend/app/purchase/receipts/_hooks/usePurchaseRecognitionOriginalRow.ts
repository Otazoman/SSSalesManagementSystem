import { useDocumentRead } from "../../../inventory/_data/inventory-swr";
import type { PickerRow } from "../../../_shared/ui/DocumentPickerList";
import type { PurchaseRecognitionRecord } from "../_types";

// BUG-162: 対象の元仕入伝票は一覧から選ぶ(PurchaseRecognitionOriginalPickerModal)。
// ここでは選んでいる伝票の表示用に詳細を読む。取れなければ番号だけを出す
export function usePurchaseRecognitionOriginalRow({ originalRecognitionId }: { originalRecognitionId: string }) {
  const { data } = useDocumentRead<PurchaseRecognitionRecord>(
    originalRecognitionId ? `/api/purchase-recognitions/${encodeURIComponent(originalRecognitionId)}` : null,
  );
  const loaded = !!data && data.id === originalRecognitionId;
  const originalRow: PickerRow | null = originalRecognitionId
    ? {
        id: originalRecognitionId,
        title: loaded ? (data.title ?? null) : null,
        partnerId: loaded ? (data.partnerId ?? null) : null,
        date: loaded && data.recognitionDate ? String(data.recognitionDate).split("T")[0] : null,
        amount: loaded ? (data.totalAmount ?? null) : null,
      }
    : null;
  return { originalRow };
}
