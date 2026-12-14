import { and, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import type { AppDb } from "../db/create-db";
import { inJsonList } from "../repository/in-json-list";

/**
 * BUG-158: 指定した伝票のうち、変更申請(UPDATE)が承認待ちのものの ID を返す。
 * 変更申請中も伝票の状態は「承認済み」のまま(承認されるまで元の内容が有効)なので、画面に申請中と表示するために申請から調べる。
 * 差し戻された申請(REMANDED)は承認待ちではないため含めない。
 * 問い合わせは件数によらず1回(BUG-161: inJsonList)。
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
        inJsonList(schema.masterApprovalRequests.targetId, targetIds),
      ),
    );
  return new Set(rows.map((row) => row.targetId));
}
