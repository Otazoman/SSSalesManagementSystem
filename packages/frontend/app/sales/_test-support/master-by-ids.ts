// テスト用: 品目・取引先を id で読む by-ids(PERF-13)の応答を、fetch のスタブで返す。
// 画面は全件を読まず、表示する id だけを by-ids で読むため、テストはこの応答で名前を出す。
import { vi } from "vitest";
import { resetMasterRowBatchForTests } from "../../_shared/hooks/master-row-batch";

interface NamedRow {
  id: string;
  name: string;
  [key: string]: unknown;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/**
 * fetch を、品目・取引先のスタブに差し替える(それ以外の URL は失敗させる)。
 * - by-ids(/api/products/by-ids・/api/partners/by-ids): ids の行を返す
 * - 候補検索(/api/products・/api/partners の keyword): 名前・id に keyword を含む行を、{data, pagination} で返す
 * 返り値の spy で読みに来た URL を確かめられる。使ったあとは resetMasterByIdsForTests を呼ぶこと。
 */
export function stubMasterByIds(rows: { products?: NamedRow[]; partners?: NamedRow[] }) {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    const table = url.pathname === "/api/products" || url.pathname === "/api/products/by-ids" ? rows.products ?? [] : url.pathname === "/api/partners" || url.pathname === "/api/partners/by-ids" ? rows.partners ?? [] : null;
    if (table === null) throw new Error(`想定外の読み込み: ${url.pathname}`);
    if (url.pathname.endsWith("/by-ids")) {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => id !== "");
      return jsonResponse(table.filter((r) => ids.includes(r.id)));
    }
    const keyword = (url.searchParams.get("keyword") ?? "").trim().toLowerCase();
    const hits = table.filter((r) => `${r.id} ${r.name}`.toLowerCase().includes(keyword));
    return jsonResponse({ data: hits, pagination: { total: hits.length, page: 1, limit: 20, totalPages: 1 } });
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

/** テストの後始末: fetch のスタブと by-ids のキャッシュを空にする */
export function resetMasterByIdsForTests(): void {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
}
