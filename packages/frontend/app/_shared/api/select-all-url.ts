// PERF-12: 「条件に合う全件を選択」の URL。一覧の URL から、検索条件(クエリ)だけを付けて作る。
// page・limit・並び順(sortBy/sortOrder)は付けない(select-all の API はこれらを無視する)。
// CSV の URL(csv-download-url.ts)と同じ考え方。条件が無ければ素のパスを返す。
const PAGING_AND_SORT_KEYS = ["page", "limit", "sortBy", "sortOrder"];

export function selectAllUrlOfList(selectAllPath: string, listUrl: string): string {
  const index = listUrl.indexOf("?");
  const params = new URLSearchParams(index === -1 ? "" : listUrl.slice(index + 1));
  for (const key of PAGING_AND_SORT_KEYS) params.delete(key);
  const query = params.toString();
  return query ? `${selectAllPath}?${query}` : selectAllPath;
}
