import { drizzle } from "drizzle-orm/d1";
import * as logSchema from "../db/audit-schema";
import { getSession } from "../platform/auth/get-session";

export async function writeAuditLog(
  c: any,
  action: string,
  tableName: string,
  recordId: string,
  oldValues?: any,
  newValues?: any,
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
    isAuditEnabled =
      newValues.is_audit_log_enabled === true ||
      newValues.is_audit_log_enabled === "true";
  }

  // 厳格シャットアウト
  if (!isAuditEnabled) {
    return;
  }

  try {
    const logDb = drizzle(c.env.DB_LOG, { schema: logSchema });
    // Item1: 実行者はusers.idではなくemployeeNumberで記録する(列名はuserIdのまま、値の意味だけ変更)
    const userId = session?.employeeNumber || "SYSTEM";

    await logDb.insert(logSchema.auditLogs).values({
      id: crypto.randomUUID(),
      userId: userId,
      action: action,
      tableName: tableName,
      recordId: recordId,
      oldValues: oldValues ? JSON.stringify(oldValues) : null,
      newValues: newValues ? JSON.stringify(newValues) : null,
      performedAt: new Date(),
    });
  } catch (err) {
    console.error(
      "⚠️ 監査ログ隔離データベースへの書き込みに失敗しました:",
      err,
    );
  }
}

/**
 * TSK-016: CSV の取込などで、行ごとの監査ログをまとめて1回の batch で書き込む(D1 を使う回数を行数によらず一定にする)。
 * 記録する内容・記録するかどうかの判定・失敗した時の扱い(書き込みに失敗しても処理は止めない)は writeAuditLog と同じ
 */
export async function writeAuditLogs(
  c: any,
  entries: ReadonlyArray<{ action: string; tableName: string; recordId: string; oldValues?: any; newValues?: any }>,
  forceAuditEnabled?: boolean,
) {
  if (entries.length === 0) return;
  const session = await getSession(c);
  const isAuditEnabled = forceAuditEnabled !== undefined ? forceAuditEnabled : session?.isAuditEnabled === true;
  if (!isAuditEnabled) return;

  try {
    const logDb = drizzle(c.env.DB_LOG, { schema: logSchema });
    const userId = session?.employeeNumber || "SYSTEM";
    const statements = entries.map((entry) =>
      logDb.insert(logSchema.auditLogs).values({
        id: crypto.randomUUID(),
        userId,
        action: entry.action,
        tableName: entry.tableName,
        recordId: entry.recordId,
        oldValues: entry.oldValues ? JSON.stringify(entry.oldValues) : null,
        newValues: entry.newValues ? JSON.stringify(entry.newValues) : null,
        performedAt: new Date(),
      }),
    );
    await logDb.batch(statements as [(typeof statements)[number], ...typeof statements]);
  } catch (err) {
    console.error("⚠️ 監査ログ隔離データベースへの書き込みに失敗しました:", err);
  }
}
