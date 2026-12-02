import { useMemo } from "react";
import useSWR from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import type { PurchaseRecognitionRecord } from "../_types";

type OriginalCandidate = { id: string; label: string };
const NONE: OriginalCandidate[] = [];

// 追加要望L-2-a: 返品・値引・赤伝の「対象の元仕入伝票」の候補(同じ取引先の承認済みの通常仕入)
// 読み込みは SWR(伝票の preset)。取引先・伝票種別が変わった時、候補が無い時は読まない
export function usePurchaseRecognitionOriginalCandidates({
  partnerId,
  documentType,
}: {
  partnerId: string;
  documentType: PurchaseRecognitionRecord["documentType"];
}) {
  const { data, error } = useSWR<PurchaseRecognitionRecord[] | { data?: PurchaseRecognitionRecord[] }>(
    !partnerId || documentType === "PURCHASE"
      ? null
      : `/api/purchase-recognitions?partnerId=${encodeURIComponent(partnerId)}&documentType=PURCHASE&status=APPROVED`,
    (url: string) => apiFetch(url),
    DOCUMENT_SWR_OPTIONS,
  );

  const originalCandidates = useMemo<OriginalCandidate[]>(() => {
    // 失敗した時は候補を空にする(以前の挙動)
    if (!data || error) return NONE;
    const list: PurchaseRecognitionRecord[] = Array.isArray(data) ? data : data.data || [];
    return list.slice(0, 200).map((x) => ({
      id: x.id,
      label: `${x.id} ${x.recognitionDate ? String(x.recognitionDate).split("T")[0] : ""} ¥${(x.totalAmount ?? 0).toLocaleString()}`,
    }));
  }, [data, error]);

  return { originalCandidates };
}
