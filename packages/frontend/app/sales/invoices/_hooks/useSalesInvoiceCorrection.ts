import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { SalesInvoiceRecord, SalesInvoiceItem } from "../_types";
import { todayJst } from "../../../_shared/jst-date";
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
 * 同じ取引先の承認済みの通常売上の候補の取得を行う。
 */
export function useSalesInvoiceCorrection({
  editingId,
  redSlipSource,
  currentUserEmployeeNumber,
  header,
  items,
}: UseSalesInvoiceCorrectionProps) {
  const {
    partnerId,
    documentType,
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

  // 追加要望L-2-a: 返品・値引・赤伝の「対象の元売上伝票」の候補(同じ取引先の承認済みの通常売上)
  const [originalCandidates, setOriginalCandidates] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (!partnerId || documentType === "SALE") {
      setOriginalCandidates([]);
      return;
    }
    apiFetch<SalesInvoiceRecord[] | { data?: SalesInvoiceRecord[] }>(
      `/api/sales-invoices?partnerId=${encodeURIComponent(partnerId)}&documentType=SALE&status=APPROVED`,
    )
      .then((data) => {
        const list: SalesInvoiceRecord[] = Array.isArray(data) ? data : data.data || [];
        setOriginalCandidates(
          list.slice(0, 200).map((x) => ({
            id: x.id,
            label: `${x.id} ${x.invoiceDate ? String(x.invoiceDate).split("T")[0] : ""} ¥${(x.totalAmount ?? 0).toLocaleString()}`,
          })),
        );
      })
      .catch(() => setOriginalCandidates([]));
  }, [partnerId, documentType]);

  return { originalCandidates };
}
