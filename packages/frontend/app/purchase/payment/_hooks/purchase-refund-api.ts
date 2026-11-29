import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { RefundPayload, RefundRecord } from "../../../_shared/refunds";

// REQ-030 手順4b: 仕入先からの返金の API(支払の詳細・単体支払の一覧・返金のタブから使う)
export async function registerPurchaseRefund(payload: RefundPayload): Promise<string> {
  const res = await apiFetch<{ id: string; message?: string }>("/api/purchase-refunds/register", {
    method: "POST",
    json: payload,
    defaultErrorMessage: "返金の登録に失敗しました",
  });
  return res.message ? `返金[${res.id}]: ${res.message}` : `返金[${res.id}]を登録しました`;
}

export async function deletePurchaseRefund(id: string): Promise<string> {
  const res = await apiFetch<{ message?: string }>(`/api/purchase-refunds/${encodeURIComponent(id)}`, {
    method: "DELETE",
    defaultErrorMessage: "返金の削除に失敗しました",
  });
  return res.message || "返金を削除しました";
}

export function listPurchaseRefunds(): Promise<RefundRecord[]> {
  return apiFetch<RefundRecord[]>("/api/purchase-refunds", { defaultErrorMessage: "返金の取得に失敗しました" });
}
