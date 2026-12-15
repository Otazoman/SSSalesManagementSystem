// PERF-14: CSV 出力の監査ログ(EXPORT_*_CSV)に載せる検索条件。一覧の SEARCH_*_LIST の searchConditions と同じ
// 「検索条件のキーと値」の形にする。ページ・並び順(page/limit/sortBy/sortOrder)と空の値は載せない
const NON_FILTER_KEYS = new Set(["page", "limit", "sortBy", "sortOrder"]);

export function csvSearchConditions(query: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([key, value]) => !NON_FILTER_KEYS.has(key) && value !== undefined && value !== "",
    ),
  );
}
