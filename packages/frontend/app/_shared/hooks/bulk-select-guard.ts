import { BULK_SELECT_MAX, ZENGIN_BULK_MAX } from "shared/validation/bulk-select";

// PERF-12: 一括操作の件数の確認・上限。一覧の全件選択で件数が多くなりうるため、実行の前に件数を確認し上限を超えたら止める。

/** 一括操作の前の確認文(件数入り) */
export function bulkConfirmMessage(count: number): string {
  return `${count.toLocaleString("ja-JP")}件を処理します。よろしいですか？`;
}

/** 一括操作の上限(BULK_SELECT_MAX)を超えた時の案内。超えていなければ null */
export function bulkSelectLimitError(count: number): string | null {
  if (count <= BULK_SELECT_MAX) return null;
  return `一度に処理できるのは ${BULK_SELECT_MAX.toLocaleString("ja-JP")} 件までです。選択を減らしてください`;
}

/** 全銀振込データの上限(ZENGIN_BULK_MAX)を超えた時の案内。超えていなければ null */
export function zenginLimitError(count: number): string | null {
  if (count <= ZENGIN_BULK_MAX) return null;
  return `全銀振込データは一度に ${ZENGIN_BULK_MAX.toLocaleString("ja-JP")} 件までです。選択を減らしてください`;
}
