// 仕訳ルールマスタの入力チェック・応答の定義は packages/shared/src/master/journal-posting-rules.ts に1か所だけ置く
// (API の説明書・backend の入力チェックと service の型・frontend の型が同じ定義を使う)。
// ここは既存の読み込み先(routes・repository・service・platform/journal)を変えないための再公開。
export {
  JOURNAL_EVENT_TYPES,
  JournalEventTypeSchema,
  JournalPostingPatternInputSchema,
  UpdateJournalPostingRuleSchema,
  journalPostingRuleRecordSchema,
  journalPostingRuleListResponseSchema,
} from "shared/master/journal-posting-rules";
export type {
  JournalEventType,
  JournalPostingPatternInput,
  UpdateJournalPostingRuleInput,
} from "shared/master/journal-posting-rules";
