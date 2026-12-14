import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { AppDb } from "../db/create-db";
import { IN_CHUNK_SIZE } from "../repository/chunked-fetch";

/**
 * BUG-158: 指定した伝票のうち、変更申請(UPDATE)が承認待ちのものの ID を返す。
 * 変更申請中も伝票の状態は「承認済み」のまま(承認されるまで元の内容が有効)なので、画面に申請中と表示するために申請から調べる。
 * 差し戻された申請(REMANDED)は承認待ちではないため含めない。
 * 問い合わせは常に1回にする(D1 は1リクエスト50回まで)。件数が多くて IN 句に入らない時は、承認待ちの申請を種類だけで読んで絞り込む。
 */
export async function findPendingUpdateTargetIds(
  db: AppDb,
  targetType: string,
  targetIds: readonly string[],
): Promise<Set<string>> {
  if (targetIds.length === 0) return new Set();
  const rows = await db
    .select({ targetId: schema.masterApprovalRequests.targetId })
    .from(schema.masterApprovalRequests)
    .where(
      and(
        eq(schema.masterApprovalRequests.targetType, targetType),
        eq(schema.masterApprovalRequests.requestType, "UPDATE"),
        eq(schema.masterApprovalRequests.status, "PENDING"),
        targetIds.length <= IN_CHUNK_SIZE
          ? inArray(schema.masterApprovalRequests.targetId, [...targetIds])
          : undefined,
      ),
    );
  const requested = new Set(targetIds);
  return new Set(rows.map((row) => row.targetId).filter((id) => requested.has(id)));
}
