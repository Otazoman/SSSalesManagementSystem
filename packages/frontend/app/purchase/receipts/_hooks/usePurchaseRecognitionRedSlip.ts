import { useEffect } from "react";
import type { PurchaseRecognitionRecord, PurchaseRecognitionItem } from "../_types";
import { todayJst } from "../../../_shared/jst-date";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 追加要望L-2-a: 元の仕入から「赤伝を起票」する場合のプレフィル(新規フォームのみ)
export function usePurchaseRecognitionRedSlip({
  state,
  editingId,
  redSlipSource,
  currentUserEmployeeNumber,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  editingId: string | null;
  redSlipSource?: PurchaseRecognitionRecord | null;
  currentUserEmployeeNumber?: string;
}) {
  const {
    setRecognitionTitle,
    setPartnerId,
    setDocumentType,
    setOriginalRecognitionId,
    setOrderId,
    setRecognitionDate,
    setProjectId,
    setPurchasePersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    setMemo,
    setItems,
  } = state;

  // 明細は元の内容をコピーし、発注明細との紐づけは引き継がない
  useEffect(() => {
    if (editingId || !redSlipSource) return;
    const src = redSlipSource;
    setRecognitionTitle(src.title ? `赤伝: ${src.title}` : "");
    setPartnerId(src.partnerId || "");
    setDocumentType("CORRECTION");
    setOriginalRecognitionId(src.id);
    setOrderId("");
    setRecognitionDate(todayJst());
    setProjectId(src.projectId || "");
    setPurchasePersonEmployeeNumber(src.purchasePersonEmployeeNumber || "");
    setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");
    setMemo(`元仕入[${src.id}]の赤伝`);
    setItems(
      (src.items || []).map((it: PurchaseRecognitionItem) => ({
        itemId: it.itemId || "",
        itemName: it.itemName || "",
        inputType: it.inputType || "MASTER",
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        unitCode: it.unitCode || "",
        taxCategoryCode: it.taxCategoryCode || "",
        accountCode: it.accountCode || null,
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redSlipSource, editingId]);
}
