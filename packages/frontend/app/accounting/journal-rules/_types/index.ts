// 仕訳ルールマスタの型は packages/shared/src/master/journal-posting-rules.ts(Backend の応答の定義から作る)を使う
import type {
  JournalEventType as SharedJournalEventType,
  JournalPostingPatternRecord,
  JournalPostingRuleRecord as SharedJournalPostingRuleRecord,
} from "shared/master/journal-posting-rules";

export type JournalEventType = SharedJournalEventType;

export type VariableAccountPriority = SharedJournalPostingRuleRecord["variableAccountPriority"];

// V-5: 仕訳の組(借方〇〇/貸方〇〇)ごとの科目。組の種類はバックエンドが事象ごとに固定で返す
export type JournalPatternLineKind = JournalPostingPatternRecord["lineKind"];

export type JournalPostingPattern = JournalPostingPatternRecord;

export type JournalPostingRuleRecord = SharedJournalPostingRuleRecord;

export interface TaxCategoryLookup {
  code: string;
  name: string;
  taxRate: number;
}

export interface AccountLookup {
  code: string;
  name: string;
}
