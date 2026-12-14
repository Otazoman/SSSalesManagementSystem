/**
 * targetType = "purchase_recognitions" 用のTargetAdapter実装(sales-invoices.adapter.tsと完全に
 * 対称な方針)。REGISTER(初回承認申請)は既にDRAFT行として実在する仕入の「ステータス確定」として
 * 扱う。仕訳は承認確定時に自動転記せず、仕訳データ出力画面で「伝票を選んで仕訳を作成」する(V-4)。
 */
import { PurchaseRecognitionRepository } from "../../routes/purchase/recognitions/purchase-recognition.repository";
import { PurchaseRecognitionService } from "../../routes/purchase/recognitions/purchase-recognition.service";
import {
  buildPurchaseRecognitionItemInsertRow,
  PurchaseRecognitionItemInput,
} from "../../routes/purchase/recognitions/purchase-recognition-item-mapper";
import { WorkflowTasksRepository } from "../../routes/workflow/workflow-tasks/workflow-tasks.repository";
import { NotFoundError } from "../../platform/http/http-error";
import { resolveEmployeeNumberByUserId } from "../../platform/repository/fallback-operator";
import type {
  TargetAdapter,
  ResolveAmountParams,
  ApplyApprovedParams,
  TaskPreviewParams,
  TaskPreviewResult,
  HistoryPreviewParams,
  HistoryPreviewResult,
} from "./registry";
import { recalculateDocumentTotals } from "../../platform/tax/recalculate-document-totals";
import type { PurchaseRecognitionPayload } from "../../routes/purchase/recognitions/purchase-recognition.schema";
import { assertPurchaseRemainingQuantities } from "../../routes/purchase/recognitions/purchase-recognition-remaining-quantity";
import { getCompanySettings } from "../../platform/kv/company-settings-cache";
import type { RequestScope } from "../../platform/http/request-scope";

// 退避データ(承認申請の内容)の型。旧い退避データには無い項目があるため、header は optional(Partial)にする
type PurchaseRecognitionUpdateItem = NonNullable<PurchaseRecognitionPayload["items"]>[number];

interface PurchaseRecognitionUpdateSnapshot {
  header?: Partial<PurchaseRecognitionPayload>;
  items?: PurchaseRecognitionUpdateItem[];
}

async function resolveAmount({ db, targetId, payload }: ResolveAmountParams): Promise<number> {
  if (payload.totalAmount !== undefined) {
    return Number(payload.totalAmount) || 0;
  }
  const repo = PurchaseRecognitionRepository.fromDb(db);
  const recognition = await repo.findRecognitionById(targetId);
  if (!recognition) {
    throw new NotFoundError("対象の仕入レコードが存在しません");
  }
  return Number(recognition.totalAmount || 0);
}

// BUG-141: 承認確定の瞬間に、残数量を超えていないか確かめる(承認の書き込みより前に読む。自分自身の承認済みの数量は数えない)。
// 読み取りは db(承認の書き込みを記録する db)でも実行される。会社設定は scope.env から読むため、scope が無ければ確かめられず止める
async function assertRemainingOnApproval(
  repo: PurchaseRecognitionRepository,
  scope: RequestScope | undefined,
  recognitionId: string,
  documentType: string,
  items: ReadonlyArray<{ sourceOrderItemId?: string | null; quantity: unknown }>,
): Promise<void> {
  if (documentType !== "PURCHASE") return;
  const lines = items
    .filter((item) => !!item.sourceOrderItemId)
    .map((item) => ({ sourceOrderItemId: item.sourceOrderItemId, quantity: Number(item.quantity) || 0 }));
  if (lines.length === 0) return;
  if (!scope) {
    throw new Error("仕入の承認確定には RequestScope(会社設定)が必要ですが渡されていません");
  }
  const settings = (await getCompanySettings(scope.env.COMPANY_SETTINGS)) ?? {};
  await assertPurchaseRemainingQuantities(
    repo,
    settings,
    { id: recognitionId, documentType, items: lines },
    { excludeRecognitionIds: [recognitionId], messagePrefix: `仕入[${recognitionId}]を承認できません: ` },
  );
}

// 保存されている伝票の明細で確かめる(承認で明細を入れ替えない場合)
async function assertStoredRemainingOnApproval(
  repo: PurchaseRecognitionRepository,
  scope: RequestScope | undefined,
  recognitionId: string,
): Promise<void> {
  const stored = await repo.findRecognitionById(recognitionId);
  if (!stored) return;
  await assertRemainingOnApproval(repo, scope, recognitionId, stored.documentType, await repo.findRecognitionItems(recognitionId));
}

async function applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams): Promise<void> {
  const repo = PurchaseRecognitionRepository.fromDb(db);
  const approverEmployeeNumber = await resolveEmployeeNumberByUserId(db, userId);

  if (reqParent.requestType === "DELETE") {
    if (!scope) {
      console.error("仕入の削除承認確定にはRequestScope(R2バインディング)が必要ですが渡されていません");
      return;
    }
    const repo = new PurchaseRecognitionRepository(scope.env.DB);
    const service = new PurchaseRecognitionService(repo, scope);
    await service.performRecognitionDeletion(reqParent.targetId);
    return;
  }

  if (reqParent.requestType === "REGISTER") {
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateRecognition(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // UPDATE: 承認済み仕入の編集申請。退避スナップショットを正式反映する
  const contextRecord = await WorkflowTasksRepository.getApprovalContext(db, reqParent.id);

  if (!contextRecord || !contextRecord.generalMemo) {
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateRecognition(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // BUG-048: 読み取りに失敗した申請内容は、内容を変えずに承認済みにする(従来どおり)。
  // 反映の書き込みは repo.applyApprovedUpdate の1回の batch で行い、失敗した場合はエラーを返す(明細が消えたまま承認済みにしない)
  let snapshot: PurchaseRecognitionUpdateSnapshot;
  try {
    snapshot = JSON.parse(contextRecord.generalMemo) as PurchaseRecognitionUpdateSnapshot;
  } catch (jsonErr) {
    console.error("仕入編集申請の退避データを読み取れないため、内容は変えずに承認済みにします:", jsonErr);
    await assertStoredRemainingOnApproval(repo, scope, reqParent.targetId);
    await repo.updateRecognition(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }
  const header = snapshot.header || {};

  // BUG-141: 反映後の伝票の残数量を、申請内容の伝票種別・明細(明細を含まない古い申請は保存済みの明細)で確かめる
  if (Array.isArray(snapshot.items)) {
    await assertRemainingOnApproval(repo, scope, reqParent.targetId, header.documentType ?? "PURCHASE", snapshot.items);
  } else {
    const stored = await repo.findRecognitionById(reqParent.targetId);
    if (stored) {
      await assertRemainingOnApproval(
        repo,
        scope,
        reqParent.targetId,
        header.documentType ?? "PURCHASE",
        await repo.findRecognitionItems(reqParent.targetId),
      );
    }
  }

  // BUG-042: 反映する合計・消費税は、申請内容の明細から計算し直す(会社設定の端数処理)。RequestScope が無い場合は申請時の値
  const totals = scope
    ? await recalculateDocumentTotals(
        scope.env.COMPANY_SETTINGS,
        { items: snapshot.items, totalAmount: header.totalAmount, taxAmount: header.taxAmount },
        await repo.findTaxCategoryRates(),
      )
    : header;
  const headerData = {
    title: header.title ?? null,
    partnerId: header.partnerId ?? undefined,
    orderId: header.orderId ?? null,
    recognitionDate: header.recognitionDate ? new Date(header.recognitionDate) : undefined,
    status: "APPROVED",
    documentType: header.documentType ?? "PURCHASE",
    originalRecognitionId: header.originalRecognitionId ?? null,
    totalAmount: totals.totalAmount || 0,
    taxAmount: totals.taxAmount || 0,
    memo: header.memo ?? null,
    companyName: header.companyName ?? null,
    companyDepartment: header.companyDepartment ?? null,
    purchasePersonEmployeeNumber: header.purchasePersonEmployeeNumber ?? null,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber ?? null,
    companyAddress: header.companyAddress ?? null,
    companyTel: header.companyTel ?? null,
    companyFax: header.companyFax ?? null,
    paymentTerms: header.paymentTerms ?? null,
    // BUG-074: 変更申請でプロジェクトを変えられるようにする(projectId を含まない以前の申請では変えない)
    ...(header.projectId !== undefined ? { projectId: header.projectId || null } : {}),
    updatedBy: approverEmployeeNumber,
    updatedAt: now,
  };

  const itemRows = Array.isArray(snapshot.items)
    ? snapshot.items.map((item, index) => buildPurchaseRecognitionItemInsertRow(item as PurchaseRecognitionItemInput, reqParent.targetId, index))
    : null;

  await repo.applyApprovedUpdate(reqParent.targetId, headerData, itemRows, {
    id: crypto.randomUUID(),
    purchaseRecognitionId: reqParent.targetId,
    version: 1,
    action: "UPDATE",
    snapshotData: contextRecord.generalMemo,
    changedById: approverEmployeeNumber,
    changedAt: now,
    comment: "承認により内容を反映しました",
  });
}

// 差戻し・取消確定時: REGISTER(初回の承認申請中)はDRAFTへ戻す。UPDATE(承認済み仕入の変更申請)は、申請中も
// 対象はAPPROVEDのまま(handleRequestUpdateはスナップショットを退避するのみで対象を書き換えない)なので
// APPROVEDへ戻す。DELETE(削除申請)の差戻しは、削除申請時にPENDING_DELETIONへ変更した状態をAPPROVEDへ戻す。
async function applyRemanded({ db, reqParent, now }: ApplyApprovedParams): Promise<void> {
  const repo = PurchaseRecognitionRepository.fromDb(db);
  const revertStatus = reqParent.requestType === "REGISTER" ? "DRAFT" : "APPROVED";

  await repo.updateRecognition(reqParent.targetId, {
    status: revertStatus,
    updatedAt: now,
  });
}

async function buildPreviewFromLive(
  repo: PurchaseRecognitionRepository,
  targetId: string,
): Promise<{ targetName: string; data: unknown } | null> {
  const recognition = await repo.findRecognitionById(targetId);
  if (!recognition) return null;
  const items = await repo.findRecognitionItems(targetId);
  return {
    targetName: recognition.title || recognition.id,
    data: { header: recognition, items },
  };
}

async function getTaskPreview({ db, requestId, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
  const repo = PurchaseRecognitionRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  if (savedContext && savedContext.generalMemo) {
    try {
      const snapshot = JSON.parse(savedContext.generalMemo);
      const header = snapshot.header || snapshot;
      return { targetName: header.title || targetId, previewData: snapshot };
    } catch (_) {
      // フォールスルーして現在のDB内容を使う
    }
  }

  const live = await buildPreviewFromLive(repo, targetId);
  if (live) return { targetName: live.targetName, previewData: live.data };
  return { targetName: "不明な仕入", previewData: null };
}

async function getHistoryPreview({
  db,
  requestId,
  targetId,
  requestType,
}: HistoryPreviewParams): Promise<HistoryPreviewResult> {
  const repo = PurchaseRecognitionRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  let targetName = "不明な仕入";
  let snapshotNew: unknown = null;
  let snapshotOld: unknown = null;

  if (savedContext && savedContext.generalMemo) {
    try {
      const snapshot = JSON.parse(savedContext.generalMemo);
      snapshotNew = snapshot;
      const header = snapshot.header || snapshot;
      targetName = header.title || targetId;
    } catch (_) {
      targetName = "データパースエラー";
    }
  }

  if (requestType === "UPDATE" || requestType === "DELETE") {
    const live = await buildPreviewFromLive(repo, targetId);
    if (live) {
      snapshotOld = live.data;
      if (targetName === "不明な仕入") targetName = live.targetName;
    }
  } else if (!snapshotNew) {
    const live = await buildPreviewFromLive(repo, targetId);
    if (live) {
      snapshotNew = live.data;
      targetName = live.targetName;
    }
  }

  return { targetName, snapshotNew, snapshotOld };
}

export const purchaseRecognitionsAdapter: TargetAdapter = {
  // BUG-103: 仕入は「仕入管理」(purchase_receipts)の承認フローを使う
  async resolveFlowTarget() {
    return { requestType: "purchase_receipts", documentKind: "PURCHASE_RECOGNITION" };
  },
  resolveAmount,
  applyApproved,
  applyRemanded,
  getTaskPreview,
  getHistoryPreview,
};
