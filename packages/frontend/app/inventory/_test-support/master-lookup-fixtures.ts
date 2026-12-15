// 品目・取引先の by-ids / by-scan-code の応答を、テストの fetch のモックで返すための共通の部品(PERF-13)。
// 本番の backend と同じ規則: by-ids は指定した id の行を返し、by-scan-code は有効な品目だけで照合する。
import { matchProductByScanCode } from "../../_shared/product-scan-code";

export interface IdRow {
  id: string;
  status?: string;
  productBarcode?: string | null;
}

function queryParam(url: string, name: string): string | null {
  return new URL(url, "http://localhost").searchParams.get(name);
}

/** GET .../by-ids?ids=A,B の応答(配列) */
export function byIdsBody<Row extends IdRow>(rows: Row[], url: string): Row[] {
  const ids = (queryParam(url, "ids") ?? "").split(",").filter((id) => id !== "");
  return rows.filter((row) => ids.includes(row.id));
}

/** GET /api/products/by-scan-code?code=X の応答({product}。有効な品目だけで照合する) */
export function byScanCodeBody<Row extends IdRow>(rows: Row[], url: string): { product: Row | null } {
  const code = queryParam(url, "code") ?? "";
  const active = rows.filter((row) => (row.status ?? "active") === "active");
  return { product: matchProductByScanCode(active, code) ?? null };
}
