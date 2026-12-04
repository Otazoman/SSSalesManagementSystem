/**
 * targetType = "master_structures" 用のTargetAdapter実装(Phase6: 商品構成マスタへの承認機能展開)。
 * 商品単価/単位等と同じく、品目構成は登録済みidが既にDB上に"temporary"として実在する状態から
 * 申請が始まる(quotesのDRAFTと同様の考え方)ため、REGISTER承認確定時は「新規作成」ではなく
 * 「既存temporary行のステータス確定」として扱う。UPDATE(既存有効データの変更申請)は
 * partnersと同じく、承認確定時に退避スナップショット(JSON)の内容を正式反映する。
 */
import { ItemStructuresRepository } from "../../routes/master/item-structures/item-structures.repository";
import { WorkflowTasksRepository } from "../../routes/workflow/workflow-tasks/workflow-tasks.repository";
import { resolveEmployeeNumberByUserId } from "../../platform/repository/fallback-operator";
import { resolveMasterPreview, restoreMasterStatusOnRemand } from "./master-pending-change";
import type {
  TargetAdapter,
  ApplyApprovedParams,
  TaskPreviewParams,
  TaskPreviewResult,
  HistoryPreviewParams,
  HistoryPreviewResult,
} from "./registry";

async function applyApproved({
  db,
  reqParent,
  userId,
  now,
}: ApplyApprovedParams): Promise<void> {
  const repo = ItemStructuresRepository.fromDb(db);
  const approverEmployeeNumber = await resolveEmployeeNumberByUserId(db, userId);

  if (reqParent.requestType === "UPDATE") {
    const contextRecord = await WorkflowTasksRepository.getApprovalContext(
      db,
      reqParent.id,
    );
    if (contextRecord && contextRecord.generalMemo) {
      try {
        const snapshot = JSON.parse(contextRecord.generalMemo);
        const finalStatus =
          snapshot.status && snapshot.status !== "temporary"
            ? snapshot.status
            : "active";
        await repo.update(reqParent.targetId, {
          quantityRequired: snapshot.quantityRequired,
          validFrom: snapshot.validFrom ? new Date(snapshot.validFrom) : undefined,
          validTo: snapshot.validTo ? new Date(snapshot.validTo) : null,
          memo: snapshot.memo ?? null,
          status: finalStatus,
          updatedBy: approverEmployeeNumber,
          updatedAt: now,
        });
        return;
      } catch (jsonErr) {
        console.error("品目構成マスタ変更申請の退避データのパース・反映に失敗しました:", jsonErr);
      }
    }
  }

  // REGISTER(または退避データ異常時のフォールバック): 内容は既にtemporary行として
  // 実在するため、ステータスのみ確定する
  await repo.updateStatus(reqParent.targetId, "active", approverEmployeeNumber, now);
}

async function getTaskPreview({
  db,
  requestId,
  targetId,
}: TaskPreviewParams): Promise<TaskPreviewResult> {
  const repo = ItemStructuresRepository.fromDb(db);
  const structure = await repo.findById(targetId);
  return {
    targetName: structure
      ? `${structure.parentItemId} → ${structure.childItemId} (REV ${structure.revision})`
      : "不明な品目構成",
    previewData: (await resolveMasterPreview(db, requestId, structure)).newData,
  };
}

async function getHistoryPreview({
  db,
  requestId,
  targetId,
  requestType,
}: HistoryPreviewParams): Promise<HistoryPreviewResult> {
  const repo = ItemStructuresRepository.fromDb(db);
  const structure = await repo.findById(targetId);
  // BUG-089: 変更申請は、退避した変更後の内容を新しい内容、今の行を変更前の内容として出す
  const pending = await resolveMasterPreview(db, requestId, structure);
  return {
    targetName: structure
      ? `${structure.parentItemId} → ${structure.childItemId} (REV ${structure.revision})`
      : "不明な品目構成",
    snapshotNew: pending.newData,
    snapshotOld: requestType === "UPDATE" ? pending.oldData : null,
  };
}

async function applyRemanded(params: ApplyApprovedParams): Promise<void> {
  const repo = ItemStructuresRepository.fromDb(params.db);
  await restoreMasterStatusOnRemand(params, {
    findStatus: async (id) => (await repo.findById(id))?.status,
    setStatus: async (id, status) => {
      const operator = await resolveEmployeeNumberByUserId(params.db, params.userId);
      await repo.updateStatus(id, status, operator, params.now);
    },
  });
}

export const itemStructuresAdapter: TargetAdapter = {
  applyApproved,
  applyRemanded,
  getTaskPreview,
  getHistoryPreview,
};
