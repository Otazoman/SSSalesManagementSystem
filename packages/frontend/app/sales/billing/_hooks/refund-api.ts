import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { RefundPayload, RefundRecord } from "../_types";

// REQ-030 手順4a: 得意先への返金の API(請求の詳細・単体入金の一覧・返金のタブから使う)
export async function registerRefund(payload: RefundPayload): Promise<string> {
  const res = await apiFetch<{ id: string; message?: string }>("/api/sales-refunds/register", {
    method: "POST",
    json: payload,
    defaultErrorMessage: "返金の登録に失敗しました",
  });
  return res.message ? `返金[${res.id}]: ${res.message}` : `返金[${res.id}]を登録しました`;
}

export async function deleteRefund(id: string): Promise<string> {
  const res = await apiFetch<{ message?: string }>(`/api/sales-refunds/${encodeURIComponent(id)}`, {
    method: "DELETE",
    defaultErrorMessage: "返金の削除に失敗しました",
  });
  return res.message || "返金を削除しました";
}

export function listRefunds(query: { partnerId?: string } = {}): Promise<RefundRecord[]> {
  const params = new URLSearchParams();
  if (query.partnerId) params.set("partnerId", query.partnerId);
  const qs = params.toString();
  return apiFetch<RefundRecord[]>(`/api/sales-refunds${qs ? `?${qs}` : ""}`, { defaultErrorMessage: "返金の取得に失敗しました" });
}
