import { useState, useEffect } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { PurchaseRecognitionRecord } from "../_types";

// 追加要望L-2-a: 返品・値引・赤伝の「対象の元仕入伝票」の候補(同じ取引先の承認済みの通常仕入)
export function usePurchaseRecognitionOriginalCandidates({
  partnerId,
  documentType,
}: {
  partnerId: string;
  documentType: PurchaseRecognitionRecord["documentType"];
}) {
  const [originalCandidates, setOriginalCandidates] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (!partnerId || documentType === "PURCHASE") {
      setOriginalCandidates([]);
      return;
    }
    apiFetch<PurchaseRecognitionRecord[] | { data?: PurchaseRecognitionRecord[] }>(
      `/api/purchase-recognitions?partnerId=${encodeURIComponent(partnerId)}&documentType=PURCHASE&status=APPROVED`,
    )
      .then((data) => {
        const list: PurchaseRecognitionRecord[] = Array.isArray(data) ? data : data.data || [];
        setOriginalCandidates(
          list.slice(0, 200).map((x) => ({
            id: x.id,
            label: `${x.id} ${x.recognitionDate ? String(x.recognitionDate).split("T")[0] : ""} ¥${(x.totalAmount ?? 0).toLocaleString()}`,
          })),
        );
      })
      .catch(() => setOriginalCandidates([]));
  }, [partnerId, documentType]);

  return { originalCandidates };
}
