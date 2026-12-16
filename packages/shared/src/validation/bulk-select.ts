// PERF-12: 一覧の「条件に合う全件を選択」の上限(件数)と、超えた時の 400 の文言。backend(select-all の API)と frontend(一括操作)が同じ値を使う。

/** 条件に合う全件を選択できる件数の上限(これを超えたら 400。条件を絞るよう求める) */
export const BULK_SELECT_MAX = 1000;

/** 全銀(振込データ)の一括の上限 */
export const ZENGIN_BULK_MAX = 100;

/** 件数超過時のメッセージ(CSV の上限メッセージと同じ形) */
export function bulkSelectTooManyMessage(max: number = BULK_SELECT_MAX): string {
  return `条件に合う件数が多すぎます。条件を絞ってください(上限 ${max.toLocaleString("ja-JP")} 件)`;
}
