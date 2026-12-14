import { useEffect } from "react";
import { useDocumentRead } from "../../../inventory/_data/inventory-swr";
import type { PickerRow } from "../../../_shared/ui/DocumentPickerList";
import { SalesInvoiceRecord, SalesInvoiceItem } from "../_types";
import { todayJst } from "shared/date/jst-date";
import { SalesInvoiceFormHeader } from "./useSalesInvoiceFormHeader";
import { SalesInvoiceFormItems } from "./useSalesInvoiceItems";

interface UseSalesInvoiceCorrectionProps {
  editingId: string | null;
  redSlipSource?: SalesInvoiceRecord | null;
  currentUserEmployeeNumber?: string;
  header: SalesInvoiceFormHeader;
  items: SalesInvoiceFormItems;
}

/**
 * 赤伝・返品・値引の元になる売上(対象の元売上伝票)に関するプレフィルと候補。
 * 元の売上から「赤伝を起票」したときの新規フォームへの流し込み(L-2-a)と、
 * 対象の元の売上の表示用の詳細の取得を行う(元の売上の選択は一覧のモーダルで行う)。
 */
export function useSalesInvoiceCorrection({
  editingId,
  redSlipSource,
  currentUserEmployeeNumber,
  header,
  items,
}: UseSalesInvoiceCorrectionProps) {
  const {
    setInvoiceTitle,
    setPartnerId,
    setDocumentType,
    setOriginalInvoiceId,
    setSalesOrderId,
    setInvoiceDate,
    setProjectId,
    setSalesPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    setMemo,
  } = header;
  const { setItems } = items;
  const originalInvoiceId = header.originalInvoiceId;

  // 追加要望L-2-a: 元の売上から「赤伝を起票」したときのプレフィル(新規フォームのみ。保存するまで登録されない)。
  // 明細は元の内容をコピーし、受注明細との紐づけ(sourceOrderItemId)は引き継がない
  useEffect(() => {
    if (editingId || !redSlipSource) return;
    const src = redSlipSource;
    setInvoiceTitle(src.title ? `赤伝: ${src.title}` : "");
    setPartnerId(src.partnerId || "");
    setDocumentType("CORRECTION");
    setOriginalInvoiceId(src.id);
    setSalesOrderId("");
    setInvoiceDate(todayJst());
    setProjectId(src.projectId || "");
    setSalesPersonEmployeeNumber(src.salesPersonEmployeeNumber || "");
    setInputPersonEmployeeNumber(currentUserEmployeeNumber || "");
    setMemo(`元売上[${src.id}]の赤伝`);
    setItems(
      (src.items || []).map((it: SalesInvoiceItem) => ({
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

  // BUG-162: 対象の元の売上は一覧から選ぶ(OriginalInvoicePickerModal)。選んでいる伝票の表示用に詳細を読む。
  // 取れなければ番号だけを出す
  const { data: originalDetail } = useDocumentRead<SalesInvoiceRecord>(
    originalInvoiceId ? `/api/sales-invoices/${encodeURIComponent(originalInvoiceId)}` : null,
  );
  const originalRow: PickerRow | null = originalInvoiceId
    ? {
        id: originalInvoiceId,
        title: originalDetail?.id === originalInvoiceId ? (originalDetail.title ?? null) : null,
        partnerId: originalDetail?.id === originalInvoiceId ? (originalDetail.partnerId ?? null) : null,
        date:
          originalDetail?.id === originalInvoiceId && originalDetail.invoiceDate
            ? String(originalDetail.invoiceDate).split("T")[0]
            : null,
        amount: originalDetail?.id === originalInvoiceId ? (originalDetail.totalAmount ?? null) : null,
      }
    : null;

  return { originalRow };
}
