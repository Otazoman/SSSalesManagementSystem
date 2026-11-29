import * as v from "valibot";
import { JOURNAL_SOURCE_KINDS } from "../../../platform/journal/journal-sources";

// 未転記の伝票の一覧(V-4: 伝票を選んで仕訳を作る)
export const listJournalSourcesQuerySchema = v.object({
  kind: v.picklist(JOURNAL_SOURCE_KINDS, "伝票の種別が不正です"),
  startDate: v.optional(v.pipe(v.string(), v.isoDate("開始日の形式が不正です(YYYY-MM-DD)"))),
  endDate: v.optional(v.pipe(v.string(), v.isoDate("終了日の形式が不正です(YYYY-MM-DD)"))),
  partnerId: v.optional(v.string()),
  limit: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(1), v.maxValue(500))),
});

// 選んだ1件の伝票を仕訳にする
export const postJournalSourceSchema = v.object({
  kind: v.picklist(JOURNAL_SOURCE_KINDS, "伝票の種別が不正です"),
  sourceRefId: v.pipe(v.string(), v.minLength(1, "伝票IDは必須です")),
  // REQ-030 手順3: 単体入金の前受金の充当(V-5)はやめた。指定すると 400 で断る(以前の呼び出しに理由を返すため、項目は残す)
  advanceApplications: v.optional(
    v.array(
      v.object({
        cashReceiptId: v.pipe(v.string(), v.minLength(1)),
        amount: v.pipe(v.number(), v.integer("充当額は整数で指定してください"), v.minValue(1, "充当額は1円以上で指定してください")),
      }),
    ),
  ),
});

export type ListJournalSourcesQueryInput = v.InferOutput<typeof listJournalSourcesQuerySchema>;
export type PostJournalSourceInput = v.InferOutput<typeof postJournalSourceSchema>;
