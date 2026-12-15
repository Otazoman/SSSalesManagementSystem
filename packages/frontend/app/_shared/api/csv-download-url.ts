// PERF-14: CSV ダウンロードの URL。一覧の URL から、検索条件(クエリ)だけを付けて作る。
// 呼び出し側は、ページ分割なし・並び順なしで作った一覧の URL を渡すこと(page・limit・sortBy は CSV に付けない)。
// 条件が無ければ、従来どおり素のパスだけを返す。
export function csvDownloadUrl(csvPath: string, listUrl: string): string {
  const index = listUrl.indexOf("?");
  const query = index === -1 ? "" : listUrl.slice(index + 1);
  return query ? `${csvPath}?${query}` : csvPath;
}
