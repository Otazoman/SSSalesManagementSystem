import { BadRequestError } from "./http-error";

/** 一括取得(GET .../by-ids)で一度に受け付ける件数の上限 */
export const BY_IDS_MAX_COUNT = 200;

/**
 * カンマ区切りの ids(例: "A,B,C")を配列にする。空白は除き、重複は1つにまとめる。
 * 未指定・空の時は空配列を返す。上限を超える時は 400 の業務エラーにする。
 */
export function parseIdsParam(raw: string | undefined | null): string[] {
  if (raw === undefined || raw === null) return [];
  const ids = [...new Set(raw.split(",").map((s) => s.trim()).filter((s) => s !== ""))];
  if (ids.length > BY_IDS_MAX_COUNT) {
    throw new BadRequestError(
      `一度に指定できるのは${BY_IDS_MAX_COUNT}件までです(指定は${ids.length}件)。件数を分けて指定してください`,
    );
  }
  return ids;
}
