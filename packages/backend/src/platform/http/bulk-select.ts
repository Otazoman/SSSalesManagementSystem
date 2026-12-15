import { BULK_SELECT_MAX, bulkSelectTooManyMessage } from "shared/validation/bulk-select";
import { BadRequestError } from "./http-error";
import type { PaginationParams } from "./pagination";

// PERF-12: 「条件に合う全件を選択」(select-all)用。上限+1 行まで取り、超えたら 400(CSV の上限と同じ考え方)
export const BULK_SELECT_FETCH: PaginationParams = { page: 1, limit: BULK_SELECT_MAX + 1 };

/** 上限+1 行で取った結果が上限を超えていたら 400 を投げる。超えていなければ、そのまま返す */
export function assertBulkSelectLimit<T>(rows: T[], max: number = BULK_SELECT_MAX): T[] {
  if (rows.length > max) {
    throw new BadRequestError(bulkSelectTooManyMessage(max));
  }
  return rows;
}
