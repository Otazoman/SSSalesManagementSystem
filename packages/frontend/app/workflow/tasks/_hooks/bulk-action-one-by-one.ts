/**
 * TSK-016: 一括承認・一括差戻しは、選んだ申請を1件ずつ順にサーバーへ送る。
 * 承認は、伝票の確定(在庫の増減・引当・消込状況の計算し直しなど)まで1件ずつ行うため、1回の送信に申請をまとめると、
 * Cloudflare の無料プランの上限(1回の呼び出しで D1 を使えるのは50回まで)を超えてしまう。
 * 件数のメッセージは、まとめて送った時のサーバーと同じ文言にする
 */
export type BulkActionType = "bulk-approve" | "bulk-remand";

export type BulkActionResponse = {
  success?: boolean;
  message?: string;
  /** 一括承認だけ: 次の段の承認待ちになった件の、段のロールごとの件数 */
  nextStepRoles?: Array<{ roleId: string; roleName: string; count: number }>;
};

/** 1件ずつ送った結果を、まとめて送った時のサーバーと同じ文言の件数のメッセージにする */
export function bulkActionMessage(actionType: BulkActionType, responses: BulkActionResponse[]): string {
  const successCount = responses.filter((r) => r.success).length;
  const failedCount = responses.length - successCount;
  const failedNote = failedCount > 0 ? `(失敗: ${failedCount}件)` : "";
  if (actionType === "bulk-remand") return `${successCount} 件を差戻しました。${failedNote}`;

  const byRole = new Map<string, { roleName: string; count: number }>();
  for (const role of responses.flatMap((r) => (r.success ? (r.nextStepRoles ?? []) : []))) {
    const current = byRole.get(role.roleId);
    byRole.set(role.roleId, { roleName: role.roleName, count: (current?.count ?? 0) + role.count });
  }
  const nextStepNote =
    byRole.size > 0
      ? `(うち${[...byRole.values()].map((r) => `${r.count}件は次の段「${r.roleName}」`).join("、")}の承認待ちになりました)`
      : "";
  return `${successCount} 件を承認しました${nextStepNote}。${failedNote}`;
}

/**
 * logIds を1件ずつ send で送り、件数のメッセージを返す。onProgress で何件目かを伝える。
 * 送信そのものが失敗した時(権限が無い・通信の失敗など)は、そこで止め、それまでの件数を付けたエラーにする
 */
export async function runBulkActionOneByOne(
  actionType: BulkActionType,
  logIds: string[],
  send: (logIds: string[]) => Promise<BulkActionResponse>,
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const responses: BulkActionResponse[] = [];
  for (const logId of logIds) {
    onProgress?.(responses.length + 1, logIds.length);
    try {
      responses.push(await send([logId]));
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : "一括処理に失敗しました";
      if (responses.length === 0) throw new Error(reason);
      throw new Error(`${reason}(${logIds.length}件のうち${responses.length + 1}件目で止まりました。それまでの結果: ${bulkActionMessage(actionType, responses)})`);
    }
  }
  return bulkActionMessage(actionType, responses);
}
