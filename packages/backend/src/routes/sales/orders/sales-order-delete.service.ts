import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { deleteFromPair } from "../../../platform/r2/bucket-with-fallback";
import {
  StockReservationRepository,
  releaseOrderItems,
} from "../../../platform/inventory/stock-reservation.repository";
import {
  WarehouseStockReservationRepository,
  releaseOrderItemsWarehouseAware,
} from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { createDb } from "../../../platform/db/create-db";
import { getSession } from "../../../platform/auth/get-session";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isSalesOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { SalesOrderRepository } from "./sales-order.repository";
import { RESOURCE_KEY } from "./sales-order-constants";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 受注の削除(直接削除・削除申請)。下書きは直接削除、確定済みは承認フローを通す
export class SalesOrderDeleteService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async deleteOrder(c: AppContext, id: string) {
    const oldSnapshot = await this.repo.findOrderById(id);
    if (oldSnapshot && oldSnapshot.status !== "DRAFT") {
      throw new BadRequestError("下書き以外の受注を削除するには削除申請が必要です");
    }
    return this.performOrderDeletion(c, id, oldSnapshot);
  }

  async performOrderDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    const oldSnapshot = knownSnapshot ?? (await this.repo.findOrderById(id));
    const associatedAttachments = await this.repo.findOrderAttachments(id);

    // Item7残課題6: 出荷指示・出庫・売上計上の実績がこの受注の明細を参照している場合、
    // 削除するとDB側のFK制約(salesOrderItemId/sourceOrderItemId、onDelete指定なし)違反で
    // 例外になってしまうため、明細を消す前に検知して分かりやすいエラーで止める
    // (すでに出荷または売上計上が動いた受注は削除させない)
    const existingItems = await this.repo.findOrderItems(id);
    const hasDownstreamReferences = await this.repo.hasDownstreamItemReferences(
      existingItems.map((i: any) => i.id),
    );
    if (hasDownstreamReferences) {
      throw new BadRequestError(
        "この受注はすでに出荷指示・出庫の実績、または売上計上と紐づいているため削除できません",
      );
    }

    // Item7: 確定済み(APPROVED/PENDING_DELETION、=引当済み)の受注が削除される場合、
    // 保持していた在庫引当を解放する。DRAFT削除は引当自体が発生していないため対象外。
    // Item7残課題2-5: 倉庫単位引当のledger(sales_order_item_reservations)が存在すれば
    // この機能リリース後に新方式で引き当てられた受注と判定し、そちらを解放する。ledgerが
    // 無ければリリース前に承認済みだったレガシー受注と判定し、従来の品目単位カウンタを解放する
    // (この機能ではデータ移行を行わないため、受注ごとにどちらの方式かをledgerの有無で判別する)
    // BUG-049: 引当の解放と、明細・添付・受注の削除は1回の batch で書き込む(削除に失敗した時に、引当だけが解放されたままにならないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    if (oldSnapshot && (oldSnapshot.status === "APPROVED" || oldSnapshot.status === "PENDING_DELETION")) {
      const warehouseReservationRepo = tx.include(new WarehouseStockReservationRepository(c.env.DB));
      const warehouseReservations = await warehouseReservationRepo.findReservationsByOrderItemIds(
        existingItems.map((i: any) => i.id),
      );
      if (warehouseReservations.length > 0) {
        await releaseOrderItemsWarehouseAware(warehouseReservationRepo, existingItems, new Date());
      } else {
        const stockReservationRepo = tx.include(new StockReservationRepository(c.env.DB));
        await releaseOrderItems(stockReservationRepo, existingItems, new Date());
      }
    }

    // 引当は上で(倉庫単位・品目単位のどちらかで)解放済みのため、明細の削除では解放しない。
    // 以前は明細の削除でも倉庫単位の引当をもう一度解放しており、他の受注の引当まで減っていた(BUG-049)
    await tx.repo.deleteOrderItems(id, { skipReservationRelease: true });
    await tx.repo.deleteOrderAttachments(id);
    await tx.repo.deleteOrder(id);
    await tx.commit();

    for (const att of associatedAttachments) {
      if (att.storageType === "R2" && att.attachmentR2Path) {
        try {
          await deleteFromPair({ primary: c.env.SALES_ORDERS_BUCKET, legacy: c.env.QUATES_BUCKET }, att.attachmentR2Path);
        } catch (r2Err) {
          console.error("R2 delete error during sales order removal:", r2Err);
        }
      }
    }
    // 差戻しで下書きに戻った伝票の場合、残っている差戻しの申請を閉じる(BUG-015)。
    // 直接削除・削除申請(下書きは直接削除)・承認不要時・削除の承認確定の、どの経路で消しても閉じる
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "sales_orders", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_SALES_ORDER", RESOURCE_KEY, id, oldSnapshot, null),
    );

    return {
      success: true,
      message: "受注データおよび紐づくR2添付ファイルを完全に削除しました",
    };
  }

  async requestOrderDeletion(c: AppContext, id: string) {
    const order = await this.repo.findOrderById(id);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");

    if (order.status === "DRAFT") {
      return this.performOrderDeletion(c, id, order);
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isSalesOrderWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      return this.performOrderDeletion(c, id, order);
    }

    if (order.status !== "APPROVED") {
      throw new BadRequestError(
        "承認処理中の受注は削除申請できません。処理完了後に再度お試しください。",
      );
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateOrder(id, {
      status: "PENDING_DELETION",
      updatedBy: employeeNumber,
      updatedAt: new Date(),
    });

    const session = await getSession(c);
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const db = createDb(c.env.DB);
    const wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
      targetType: "sales_orders",
      targetId: id,
      applicantId: applicantUserId,
      requestType: "DELETE",
      amount: order.totalAmount || 0,
      comment: `受注[${id}]の削除申請`,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `受注[${id}]の削除申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_SALES_ORDER_DELETION", RESOURCE_KEY, id, order, {
        status: "PENDING_DELETION",
      }),
    );

    return { success: true, message: "受注の削除を申請しました" };
  }
}
