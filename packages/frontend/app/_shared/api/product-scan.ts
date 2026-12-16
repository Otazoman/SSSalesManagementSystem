// 読み取り(バーコードリーダー・スキャン)で入力されたコードから、有効な品目を1件引く(PERF-13)。
// 照合の順番は backend の GET /api/products/by-scan-code が決める(商品バーコード → 品目コード。有効な品目だけ)。
import { apiFetch } from "../hooks/use-api-fetch";
import type { ProductListRow } from "../types/master-rows";

/**
 * 読んだコードで品目を引く。見つからない時は null(エラーにはしない)。空白だけのコードは問い合わせずに null。
 */
export async function lookupProductByScanCode(code: string): Promise<ProductListRow | null> {
  const trimmed = code.trim();
  if (trimmed === "") return null;
  const body = await apiFetch<{ product: ProductListRow | null }>(
    `/api/products/by-scan-code?code=${encodeURIComponent(trimmed)}`,
    { defaultErrorMessage: "品目の読み取り照合に失敗しました" },
  );
  return body.product ?? null;
}
