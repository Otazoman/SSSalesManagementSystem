import { and, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { AppDb } from "../db/create-db";
import { JOURNAL_SOURCE_DEFINITIONS, type JournalSourceKind, type ListJournalSourcesQuery } from "./journal-source-kinds";

// 仕訳になっているかの判定に使う、一覧の期間の条件・未転記の条件(一覧の各種別で共通)
// 一覧の期間(日本時間の日付)の境界。開始は当日の 0時、終了は「まで」の翌日の 0時(どちらも日本時間)
// 日時の列(入金・支払の日時など)を日本時間の日付で絞るため、UTC の 0時では 00:00〜09:00 の分が前日になる(BUG-043)
export function journalDateBounds(query: Pick<ListJournalSourcesQuery, "startDate" | "endDate">): { from?: Date; to?: Date } {
  const from = query.startDate ? new Date(`${query.startDate}T00:00:00+09:00`) : undefined;
  let to: Date | undefined;
  if (query.endDate) {
    // 「まで」は当日を含める
    to = new Date(`${query.endDate}T00:00:00+09:00`);
    to.setUTCDate(to.getUTCDate() + 1);
  }
  return { from, to };
}

export function dateRange(column: Parameters<typeof gte>[0], query: ListJournalSourcesQuery): SQL[] {
  const { from, to } = journalDateBounds(query);
  const conditions: SQL[] = [];
  if (from) conditions.push(gte(column, from));
  if (to) conditions.push(lt(column, to));
  return conditions;
}

// この伝票の仕訳(起票イベント)がまだ無い、という条件
export function notYetPosted(kind: JournalSourceKind, idColumn: Parameters<typeof eq>[0]): SQL {
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];
  // REQ-030 手順3: 単体入金は、以前の前受金(ADVANCE_RECEIPT)で仕訳済みのものも仕訳済みとして扱う(会計事象を問わない)
  if (kind === "cash_receipt") {
    return sql`NOT EXISTS (SELECT 1 FROM ${schema.journalPostingEvents} WHERE ${schema.journalPostingEvents.sourceType} = ${def.sourceType} AND ${schema.journalPostingEvents.sourceRefId} = ${idColumn})`;
  }
  return sql`NOT EXISTS (SELECT 1 FROM ${schema.journalPostingEvents} WHERE ${schema.journalPostingEvents.sourceType} = ${def.sourceType} AND ${schema.journalPostingEvents.sourceRefId} = ${idColumn} AND ${schema.journalPostingEvents.eventType} = ${def.eventType})`;
}

/**
 * REQ-030 手順2: 伝票が既に仕訳になっているか(起票イベントがあるか。FAILED も起票済みとして扱う)。
 * 仕訳にした入金消込・支払消込は取り消せない(先に仕訳を反対仕訳で戻す)ため、取消の前に確かめる
 */
export async function isJournalSourcePosted(db: AppDb, kind: JournalSourceKind, sourceRefId: string): Promise<boolean> {
  const def = JOURNAL_SOURCE_DEFINITIONS[kind];
  const rows = await db
    .select({ id: schema.journalPostingEvents.id })
    .from(schema.journalPostingEvents)
    .where(
      and(
        eq(schema.journalPostingEvents.sourceType, def.sourceType),
        eq(schema.journalPostingEvents.sourceRefId, sourceRefId),
        // 単体入金は会計事象を問わない(notYetPosted と同じ)
        kind === "cash_receipt" ? undefined : eq(schema.journalPostingEvents.eventType, def.eventType),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
