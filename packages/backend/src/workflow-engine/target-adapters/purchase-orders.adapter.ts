/**
 * targetType = "purchase_orders" 用のTargetAdapter実装(purchase-requisitions.adapter.tsと同型)。
 * 対象の発注(orders)行はDRAFTとして既にDB上に実在している状態から申請が始まるため、
 * REGISTER(初回承認申請)でも「新規作成」ではなく「既存DRAFT行のステータス確定」として扱う。
 */
import { PurchaseOrderRepository } from "../../routes/purchase/orders/purchase-order.repository";
import { PurchaseOrderService } from "../../routes/purchase/orders/purchase-order.service";
import { PurchaseOrderItemInput } from "../../routes/purchase/orders/purchase-order-item-mapper";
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
import type { PurchaseOrderPayload } from "../../routes/purchase/orders/purchase-order.schema";
import { assertAdvanceDocumentUnchanged, findAdvancePaymentOfOrder } from "../../platform/documents/advance-settlement";
import { reflectAnsweredDeliveryDatesToSalesOrders } from "../../routes/purchase/orders/purchase-order-delivery-date.service";

// 退避データ(承認申請の内容)の型。旧い退避データには無い項目があるため、header は optional(Partial)にする
type PurchaseOrderUpdateItem = NonNullable<PurchaseOrderPayload["items"]>[number];

interface PurchaseOrderUpdateSnapshot {
  header?: Partial<PurchaseOrderPayload>;
  items?: PurchaseOrderUpdateItem[];
}

async function resolveAmount({ db, targetId, payload }: ResolveAmountParams): Promise<number> {
  if (payload.totalAmount !== undefined) {
    return Number(payload.totalAmount) || 0;
  }

  const repo = PurchaseOrderRepository.fromDb(db);
  const order = await repo.findOrderById(targetId);
  if (!order) {
    throw new NotFoundError("対象の発注レコードが存在しません");
  }
  return Number(order.totalAmount || 0);
}

// 最終承認確定時: orders.status を "APPROVED" にする。UPDATE(承認済み発注の編集申請)の場合は
// 退避スナップショット(header/items)を正式反映してからAPPROVEDにする。DELETE(削除申請)の場合は
// 既存のPurchaseOrderService.performOrderDeletion()(R2添付削除込み)をそのまま呼び出す。
async function applyApproved({ db, reqParent, userId, now, scope }: ApplyApprovedParams): Promise<void> {
  const repo = PurchaseOrderRepository.fromDb(db);
  const approverEmployeeNumber = await resolveEmployeeNumberByUserId(db, userId);

  if (reqParent.requestType === "DELETE") {
    if (!scope) {
      console.error("発注の削除承認確定にはRequestScope(R2バインディング)が必要ですが渡されていません");
      return;
    }
    const repo = new PurchaseOrderRepository(scope.env.DB);
    const service = new PurchaseOrderService(repo, scope.env.DB, scope);
    await service.performOrderDeletion(reqParent.targetId);
    return;
  }

  if (reqParent.requestType === "REGISTER") {
    await repo.updateOrder(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // UPDATE: 承認済み発注の編集申請。退避スナップショットを正式反映する
  const contextRecord = await WorkflowTasksRepository.getApprovalContext(db, reqParent.id);

  if (!contextRecord || !contextRecord.generalMemo) {
    await repo.updateOrder(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }

  // BUG-048: 読み取りに失敗した申請内容は、内容を変えずに承認済みにする(従来どおり)。
  // 反映の書き込みは repo.applyApprovedUpdate の1回の batch で行い、失敗した場合はエラーを返す(明細が消えたまま承認済みにしない)
  let snapshot: PurchaseOrderUpdateSnapshot;
  try {
    snapshot = JSON.parse(contextRecord.generalMemo) as PurchaseOrderUpdateSnapshot;
  } catch (jsonErr) {
    console.error("発注編集申請の退避データを読み取れないため、内容は変えずに承認済みにします:", jsonErr);
    await repo.updateOrder(reqParent.targetId, {
      status: "APPROVED",
      updatedBy: approverEmployeeNumber,
      updatedAt: now,
    });
    return;
  }
  const header = snapshot.header || {};

  // BUG-042: 反映する合計・消費税は、申請内容の明細から計算し直す(会社設定の端数処理)。RequestScope が無い場合は申請時の値
  const totals = scope
    ? await recalculateDocumentTotals(
        scope.env.COMPANY_SETTINGS,
        { items: snapshot.items, totalAmount: header.totalAmount, taxAmount: header.taxAmount },
        await repo.findTaxCategoryRates(),
      )
    : header;
  // REQ-030 手順6: 前払の支払を作った後は、変更の申請でも金額・明細・取引区分を変えられない(承認の時に確かめる)
  if (scope) {
    const current = await repo.findOrderById(reqParent.targetId);
    if (current) {
      assertAdvanceDocumentUnchanged({
        documentId: (await findAdvancePaymentOfOrder(scope.env.DB, reqParent.targetId))?.id ?? null,
        label: "前払の支払",
        old: current,
        next: {
          totalAmount: totals.totalAmount || 0,
          taxAmount: totals.taxAmount || 0,
          transactionType: header.transactionType ?? current.transactionType,
        },
      });
    }
  }
  const headerData = {
    title: header.title ?? undefined,
    partnerId: header.partnerId ?? undefined,
    requestId: header.requestId ?? undefined,
    accountCode: header.accountCode ?? null,
    purchasePersonEmployeeNumber: header.purchasePersonEmployeeNumber ?? undefined,
    inputPersonEmployeeNumber: header.inputPersonEmployeeNumber ?? undefined,
    companyName: header.companyName ?? null,
    companyDepartment: header.companyDepartment ?? null,
    companyAddress: header.companyAddress ?? null,
    companyTel: header.companyTel ?? null,
    companyFax: header.companyFax ?? null,
    deliveryDate: header.deliveryDate ?? null,
    deliveryPlace: header.deliveryPlace ?? null,
    deliveryPlaceAddress: header.deliveryPlaceAddress ?? null,
    deliveryLocationId: header.deliveryLocationId ?? null,
    deliveryWarehouseId: header.deliveryWarehouseId ?? null,
    // REQ-005: 直送の指定。申請内容に無ければ(以前の申請)変えない
    isDirectShipment: header.isDirectShipment === undefined ? undefined : header.isDirectShipment === true,
    directSalesOrderId:
      header.isDirectShipment === undefined
        ? undefined
        : header.isDirectShipment === true
          ? header.directSalesOrderId || null
          : null,
    paymentTerms: header.paymentTerms ?? null,
    // REQ-030 手順7: 前払済(isPaid / paidAt)は前払の支払の支払消込で自動で付けるため、変更の申請では変えない
    // REQ-030 手順5: 取引区分(申請内容に無ければ変えない)
    transactionType: header.transactionType ?? undefined,
    totalAmount: totals.totalAmount || 0,
    taxAmount: totals.taxAmount || 0,
    memo: header.memo ?? null,
    status: "APPROVED",
    updatedBy: approverEmployeeNumber,
    updatedAt: now,
  };

  // 2026-10-18: 申請内容の明細のうち、この発注に既にある明細ID(item.id)を持つものはそのIDのまま更新する
  // (入庫・仕入・受注とのつながりを保つ。以前は全件を新しいIDで入れ直していた)
  const itemRows = Array.isArray(snapshot.items)
    ? await repo.buildSyncedItemRows(
        reqParent.targetId,
        snapshot.items as Array<PurchaseOrderItemInput & { id?: string | null }>,
      )
    : null;

  await repo.applyApprovedUpdate(reqParent.targetId, headerData, itemRows);

  // 新規要望(2026-10-18): 申請時に回答納期の受注への反映が指定されていれば、変更が確定したこの時点で反映する
  // (反映の失敗で承認確定自体を失敗させない。受注側は後から納期のみ更新APIで再反映できる)
  if (header.deliveryDateReflection) {
    try {
      await reflectAnsweredDeliveryDatesToSalesOrders(
        db,
        reqParent.targetId,
        header.deliveryDateReflection,
        approverEmployeeNumber,
      );
    } catch (err) {
      console.error("発注の回答納期の受注への反映に失敗しました:", err);
    }
  }
}

// 差戻し・取消確定時: REGISTER(初回の承認申請中)はDRAFTへ戻す。UPDATE(承認済み発注の変更申請)は、申請中も
// 対象はAPPROVEDのまま(handleRequestUpdateはスナップショットを退避するのみで対象を書き換えない)なので
// APPROVEDへ戻す。DELETE(削除申請)の差戻しは、削除申請時にPENDING_DELETIONへ変更した状態をAPPROVEDへ戻す。
async function applyRemanded({ db, reqParent, now }: ApplyApprovedParams): Promise<void> {
  const repo = PurchaseOrderRepository.fromDb(db);
  const revertStatus = reqParent.requestType === "REGISTER" ? "DRAFT" : "APPROVED";

  await repo.updateOrder(reqParent.targetId, {
    status: revertStatus,
    updatedAt: now,
  });
}

async function buildPreviewFromLive(
  repo: PurchaseOrderRepository,
  targetId: string,
): Promise<{ targetName: string; data: unknown } | null> {
  const order = await repo.findOrderById(targetId);
  if (!order) return null;
  const items = await repo.findOrderItems(targetId);
  return {
    targetName: order.title || order.id,
    data: { header: order, items },
  };
}

async function getTaskPreview({ db, requestId, targetId }: TaskPreviewParams): Promise<TaskPreviewResult> {
  const repo = PurchaseOrderRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  if (savedContext && savedContext.generalMemo) {
    try {
      const snapshot = JSON.parse(savedContext.generalMemo);
      const header = snapshot.header || snapshot;
      return {
        targetName: header.title || targetId,
        previewData: snapshot,
      };
    } catch (_) {
      // フォールスルーして現在のDB内容を使う
    }
  }

  const live = await buildPreviewFromLive(repo, targetId);
  if (live) return { targetName: live.targetName, previewData: live.data };
  return { targetName: "不明な発注", previewData: null };
}

async function getHistoryPreview({
  db,
  requestId,
  targetId,
  requestType,
}: HistoryPreviewParams): Promise<HistoryPreviewResult> {
  const repo = PurchaseOrderRepository.fromDb(db);
  const savedContext = await WorkflowTasksRepository.getApprovalContext(db, requestId);

  let targetName = "不明な発注";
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
      if (targetName === "不明な発注") targetName = live.targetName;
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

export const purchaseOrdersAdapter: TargetAdapter = {
  resolveAmount,
  applyApproved,
  applyRemanded,
  getTaskPreview,
  getHistoryPreview,
};
