import * as v from "valibot";
import {
  journalPostingRuleListResponseSchema,
  journalPostingRuleRecordSchema,
  type JournalEventType,
  type JournalPostingRuleRecord,
} from "shared/master/journal-posting-rules";

// 仕訳ルールマスタのテスト用の API 応答の作り方。作った値は必ず packages/shared/src/master/journal-posting-rules.ts の応答の定義で検査する
// (未設定の事象は、バックエンドと同じく科目すべて null・enabled=false・patterns 空で作る)

/** GET /api/journal-posting-rules の1件分。journalPostingRuleRecordSchema に合わなければ例外 */
export function journalPostingRuleFixture(
  fields: { eventType: JournalEventType } & Partial<JournalPostingRuleRecord>,
): JournalPostingRuleRecord {
  const record: JournalPostingRuleRecord = {
    variableAccountPriority: "ITEM_MASTER_FIRST",
    variableAccountFallbackCode: null,
    prepaidAccountCode: null,
    advanceReceivedAccountCode: null,
    cashAccountCode: null,
    payableAccountCode: null,
    receivableAccountCode: null,
    taxAccountCode: null,
    enabled: false,
    memo: null,
    updatedBy: null,
    updatedAt: null,
    patterns: [],
    ...fields,
  };
  v.parse(journalPostingRuleRecordSchema, record);
  return record;
}

/** GET /api/journal-posting-rules の応答(配列)。journalPostingRuleListResponseSchema に合わなければ例外 */
export function journalPostingRuleListFixture(items: JournalPostingRuleRecord[]): JournalPostingRuleRecord[] {
  v.parse(journalPostingRuleListResponseSchema, items);
  return items;
}
