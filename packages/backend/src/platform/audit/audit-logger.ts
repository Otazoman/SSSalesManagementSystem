import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../../db/audit-schema";
import { getSession } from "../auth/get-session";
import { enqueueAuditLogRetry, type AuditLogRow } from "../../queue/audit-log-retry";
import type { AppContext } from "../http/app-context";
import { getAuditRequestInfo } from "./audit-request-info";
import { redactAuditValues } from "./audit-redact";

export async function writeAuditLog(
  c: AppContext,
  action: string,
  tableName: string,
  recordId: string,
  oldValues?: unknown,
  newValues?: unknown,
  forceAuditEnabled?: boolean,
) {
  // 署名付きセッションcookieから実行者の情報を取得(改ざん不可)
  const session = await getSession(c);
  const sessionIsEnabled = session?.isAuditEnabled === true;

  // 1. 引数があれば最優先、なければセッションから判定した値を使う
  let isAuditEnabled =
    forceAuditEnabled !== undefined ? forceAuditEnabled : sessionIsEnabled;

  // 2. マスタ設定の変更時だけは、newValues内の生のbooleanを見る
  if (tableName === "system_settings_kv" && newValues) {
    // 値がオブジェクトでなければ項目は無い扱い(今までの newValues.is_audit_log_enabled の読み取りと同じ結果)
    isAuditEnabled =
      typeof newValues === "object" &&
      "is_audit_log_enabled" in newValues &&
      (newValues.is_audit_log_enabled === true ||
        newValues.is_audit_log_enabled === "true");
  }

  // 厳格シャットアウト
  if (!isAuditEnabled) {
    return;
  }

  // Item1: 実行者はusers.idではなくemployeeNumberで記録する(列名はuserIdのまま、値の意味だけ変更)
  const userId = session?.employeeNumber || "SYSTEM";
  const row: AuditLogRow = {
    id: crypto.randomUUID(),
    userId: userId,
    action: action,
    tableName: tableName,
    recordId: recordId,
    oldValues: oldValues ? JSON.stringify(redactAuditValues(oldValues)) : null,
    newValues: newValues ? JSON.stringify(redactAuditValues(newValues)) : null,
    performedAt: new Date(),
    ...getAuditRequestInfo(c),
  };
  try {
    const logDb = drizzle(c.env.DB_LOG, { schema: logSchema });
    await logDb.insert(logSchema.auditLogs).values(row);
  } catch (err) {
    // TSK-017: 書き込みに失敗したら、やり直しのキューに入れる(処理は今までどおり止めない)
    await enqueueAuditLogRetry(c.env, [row], err);
  }
}

/**
 * TSK-016: CSV の取込などで、行ごとの監査ログをまとめて1回の batch で書き込む(D1 を使う回数を行数によらず一定にする)。
 * 記録する内容・記録するかどうかの判定・失敗した時の扱い(書き込みに失敗しても処理は止めない)は writeAuditLog と同じ
 */
export async function writeAuditLogs(
  c: AppContext,
  entries: ReadonlyArray<{
    action: string;
    tableName: string;
    recordId: string;
    oldValues?: unknown;
    newValues?: unknown;
  }>,
  forceAuditEnabled?: boolean,
) {
  if (entries.length === 0) return;
  const session = await getSession(c);
  const isAuditEnabled = forceAuditEnabled !== undefined ? forceAuditEnabled : session?.isAuditEnabled === true;
  if (!isAuditEnabled) return;

  const userId = session?.employeeNumber || "SYSTEM";
  // 1回の batch の全行に、同じリクエストの情報を入れる
  const requestInfo = getAuditRequestInfo(c);
  const rows: AuditLogRow[] = entries.map((entry) => ({
    id: crypto.randomUUID(),
    userId,
    action: entry.action,
    tableName: entry.tableName,
    recordId: entry.recordId,
    oldValues: entry.oldValues ? JSON.stringify(redactAuditValues(entry.oldValues)) : null,
    newValues: entry.newValues ? JSON.stringify(redactAuditValues(entry.newValues)) : null,
    performedAt: new Date(),
    ...requestInfo,
  }));
  try {
    const logDb = drizzle(c.env.DB_LOG, { schema: logSchema });
    const statements = rows.map((row) => logDb.insert(logSchema.auditLogs).values(row));
    await logDb.batch(statements as [(typeof statements)[number], ...typeof statements]);
  } catch (err) {
    // TSK-017: 書き込みに失敗したら、やり直しのキューに入れる(処理は今までどおり止めない)
    await enqueueAuditLogRetry(c.env, rows, err);
  }
}
