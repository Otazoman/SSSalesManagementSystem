import { WorkflowTasksRepository } from "../../routes/workflow/workflow-tasks/workflow-tasks.repository";
import type { AppDb } from "../../platform/db/create-db";
import type { ApplyApprovedParams } from "./registry";

/**
 * 変更・無効化の申請の退避データ(generalMemo)に入る「申請前の行の状態」のキー。画面が、行を temporary にする前の
 * 状態(active / suspended)を入れる。差戻し・取下げで行を戻す時だけ使う。承認の反映(行への書き込み)には使わない。
 */
export const PREVIOUS_STATUS_KEY = "previousStatus";

/** 画面に返す退避データから previousStatus を外した複製を返す(内部情報のため、プレビュー・履歴には出さない) */
export function stripPreviousStatus(snapshot: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...snapshot };
  delete copy[PREVIOUS_STATUS_KEY];
  return copy;
}

/** 退避データ(申請の generalMemo)の JSON を読む。壊れている・オブジェクトでない時は null */
function parseSnapshot(generalMemo: string): Record<string, unknown> | null {
  try {
    const snapshot = JSON.parse(generalMemo);
    if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)) {
      return snapshot as Record<string, unknown>;
    }
  } catch {
    // 退避データが壊れている時は、呼び出し元の既定の動作に任せる
  }
  return null;
}

/**
 * BUG-089: マスタの承認のプレビュー。変更申請は、変更後の内容を申請の退避データ(masterApprovalContexts)に持ち、
 * 承認の時に反映する(承認待ちの間、今の行は変更前の内容のまま)。以前のプレビューは今の行だけを出していたため、
 * 承認待ちの間は変更前の内容しか見えなかった。
 * 退避データがあれば「今の行に退避データを重ねたもの」を新しい内容とし、今の行を変更前の内容として返す
 * (変更前の内容を出すのは、変更申請(UPDATE)の申請履歴だけ。呼び出し元が決める)。
 * previousStatus は内部情報のため、重ねる時に外す。
 */
export async function resolveMasterPreview(
  db: AppDb,
  requestId: string,
  live: unknown,
): Promise<{ newData: unknown; oldData: unknown }> {
  if (!live || typeof live !== "object") return { newData: live, oldData: null };
  const context = await WorkflowTasksRepository.getApprovalContext(db, requestId);
  if (!context?.generalMemo) return { newData: live, oldData: null };
  const snapshot = parseSnapshot(context.generalMemo);
  if (snapshot) {
    return { newData: { ...(live as Record<string, unknown>), ...stripPreviousStatus(snapshot) }, oldData: live };
  }
  // 退避データが壊れている時は、今の行だけを出す(以前と同じ)
  return { newData: live, oldData: null };
}

/**
 * 差戻し(REMAND)・取下げ(CANCEL)のとき、マスタの行の状態を申請前へ戻す。承認が有効な時は、変更・無効化の申請を出す前に
 * 行を先に temporary にしている(承認待ちの間の表示のため)。差戻し・取下げでは、その temporary を戻さないと行が
 * temporary のまま残るため、このヘルパーで戻す。
 *
 * - REGISTER(新規の行): 何もしない(行は temporary のまま。画面から削除できる)
 * - UPDATE・SUSPEND: 退避データの previousStatus(画面が申請前に入れた状態)が active か suspended ならその値。
 *   それ以外(previousStatus が無い古い申請・temporary など)は active
 * - 行が temporary の時だけ戻す(他の状態は変えない)
 *
 * SUPERSEDED(再申請で閉じた古い申請)では呼ばない(engine.ts)。
 * db は params.db を使う(承認・差戻し・取下げの batch に含めるため)。
 */
export interface MasterStatusRestoreOps {
  /** 今の行の状態。行が無い場合は undefined か null */
  findStatus(targetId: string): Promise<string | null | undefined>;
  /** 行の状態を書き換える(更新者・更新日時の書き込みを含む) */
  setStatus(targetId: string, status: "active" | "suspended"): Promise<void>;
}

export async function restoreMasterStatusOnRemand(
  params: ApplyApprovedParams,
  ops: MasterStatusRestoreOps,
): Promise<void> {
  const { db, reqParent } = params;
  // REGISTER(新規の行は temporary のまま)などは何もしない
  if (reqParent.requestType !== "UPDATE" && reqParent.requestType !== "SUSPEND") return;

  const context = await WorkflowTasksRepository.getApprovalContext(db, reqParent.id);
  const snapshot = context?.generalMemo ? parseSnapshot(context.generalMemo) : null;
  const previous = snapshot?.[PREVIOUS_STATUS_KEY];
  const restored: "active" | "suspended" = previous === "active" || previous === "suspended" ? previous : "active";

  const current = await ops.findStatus(reqParent.targetId);
  if (current !== "temporary") return;
  await ops.setStatus(reqParent.targetId, restored);
}
