// テスト用: 品目・取引先を id で読む by-ids(PERF-13)の応答を、fetch のスタブで返す。
// 画面は全件を読まず、表示する id だけを by-ids で読むため、テストはこの応答で名前を出す。
import { vi } from "vitest";
import { resetMasterRowBatchForTests } from "../../_shared/hooks/master-row-batch";

interface NamedRow {
  id: string;
  name: string;
  [key: string]: unknown;
}

/** テスト用のユーザー(従業員番号が by-ids の id。isActive 省略は有効) */
export interface UserRow {
  id: string;
  employeeNumber: string;
  name: string;
  isActive?: boolean;
  [key: string]: unknown;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/**
 * fetch を、品目・取引先のスタブに差し替える(それ以外の URL は失敗させる)。
 * - by-ids(/api/products/by-ids・/api/partners/by-ids): ids の行を返す
 * - 候補検索(/api/products・/api/partners の keyword): 名前・id に keyword を含む行を、{data, pagination} で返す
 * - ユーザー(/api/users・/api/users/by-ids, PERF-15): by-ids は従業員番号(employeeNumber)で読む。
 *   候補検索は keyword を従業員番号・氏名に含む行。状態は status(省略・active は isActive !== false のみ、all は全部)
 * 返り値の spy で読みに来た URL を確かめられる。使ったあとは resetMasterByIdsForTests を呼ぶこと。
 */
export function stubMasterByIds(rows: { products?: NamedRow[]; partners?: NamedRow[]; users?: UserRow[] }) {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/users" || url.pathname === "/api/users/by-ids") {
      const users = rows.users ?? [];
      if (url.pathname.endsWith("/by-ids")) {
        const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => id !== "");
        return jsonResponse(users.filter((u) => ids.includes(u.employeeNumber)));
      }
      const status = url.searchParams.get("status") ?? "active";
      const keyword = (url.searchParams.get("keyword") ?? "").trim().toLowerCase();
      const hits = users
        .filter((u) => status === "all" || u.isActive !== false)
        .filter((u) => `${u.employeeNumber} ${u.name}`.toLowerCase().includes(keyword));
      return jsonResponse({ data: hits, pagination: { total: hits.length, page: 1, limit: 20, totalPages: 1 } });
    }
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
