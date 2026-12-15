import { assertSalesOrderAdvanceSettled, purchaseOrderAdvanceWarning } from "../../../platform/documents/advance-settlement";
import { and, eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { AppDb } from "../../../platform/db/create-db";
import { PurchaseOrderRepository } from "./purchase-order.repository";
import { PurchaseOrderReceiptService } from "./purchase-order-receipt.service";
import { ReceiptsRepository } from "../../inventory/receipts/receipts.repository";
import { ShipmentsRepository, ResolvedShipmentItem } from "../../inventory/shipments/shipments.repository";
import { StocksService } from "../../inventory/stocks/stocks.service";
import { SalesOrderRepository } from "../../sales/orders/sales-order.repository";
import { SalesOrderShipmentService } from "../../sales/orders/sales-order-shipment.service";
import { ensureDirectShipmentWarehouse } from "../../../platform/inventory/direct-shipment-warehouse";
import { findItemAccountCodes } from "../../../platform/repository/common-queries";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { getSession } from "../../../platform/auth/get-session";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { finishApprovalSubmission } from "../../../workflow-engine/finish-approval-submission";
import { isReceivingWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import type { DirectShipmentCompletionInput } from "./purchase-order.schema";
import { confirmDirectShipmentOfReceipt } from "./purchase-order-direct-shipment-confirm";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { INVENTORY_FLOW_TARGETS } from "../../../workflow-engine/target-adapters/inventory-stock.adapter";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "inventory_stock";

// REQ-005 第2段階: 直送の発注の「直送完了」。発注明細とつながる入庫(直送用の倉庫へ)と、受注明細とつながる
// 出庫(直送用の倉庫から得意先へ)を作り、入庫の承認(承認機能が無効なら即時)で両方を確定する。
// 入荷済数量・出荷済数量・仕入計上・売上・納品書は、今の入庫・出庫の仕組みのまま動く。
// 承認は「入出庫の承認」(inventory_stock、対象は入庫)を1回だけ通す。出庫は入庫に合わせて確定・差戻し・取下げする
export class PurchaseOrderDirectShipmentService {
  constructor(private readonly scope: RequestScope) {}

  async completeDirectShipment(
    orderId: string,
    input: DirectShipmentCompletionInput,
  ) {
    const db = this.scope.db;
    const poRepo = PurchaseOrderRepository.fromDb(db);
    const receiptsRepo = ReceiptsRepository.fromDb(db);
    const shipmentsRepo = ShipmentsRepository.fromDb(db);
    const salesOrderRepo = SalesOrderRepository.fromDb(db);

    const order = await poRepo.findOrderById(orderId);
    if (!order) throw new NotFoundError(`発注が見つかりません: ${orderId}`);
    if (!order.isDirectShipment || !order.directSalesOrderId) {
      throw new BadRequestError(`発注[${orderId}]は直送の発注ではありません`);
    }
    if (order.status !== "APPROVED") {
      throw new BadRequestError(`発注[${orderId}]が確定(承認済み)ではないため、直送完了にできません`);
    }
    const salesOrder = await salesOrderRepo.findOrderById(order.directSalesOrderId);
    if (!salesOrder) throw new NotFoundError(`直送する受注が見つかりません: ${order.directSalesOrderId}`);
    if (salesOrder.status !== "APPROVED") {
      throw new BadRequestError(`直送する受注[${salesOrder.id}]が承認済みではないため、直送完了にできません`);
    }
    // REQ-030 手順7: 前受の受注で入金が済んでいない間は、直送完了(出庫を伴う)にできない。前払の発注の未払は知らせるだけ
    await assertSalesOrderAdvanceSettled(this.scope.env.DB, salesOrder.id, "直送完了に");
    const advanceWarning = await purchaseOrderAdvanceWarning(this.scope.env.DB, orderId);
    if (await hasPendingDirectCompletion(db, orderId)) {
      throw new BadRequestError(`発注[${orderId}]には承認待ちの直送完了があります。承認・差戻しの後に操作してください`);
    }

    const lines = input.items.filter((line) => line.quantity > 0);
    if (lines.length === 0) throw new BadRequestError("直送完了にする明細を1件以上指定してください");

    const poItems = await poRepo.findOrderItems(orderId);
    const poItemById = new Map(poItems.map((item) => [item.id, item]));
    const receiptService = new PurchaseOrderReceiptService(poRepo, receiptsRepo);
    const shipmentService = new SalesOrderShipmentService(salesOrderRepo);
    // BUG-166: 検証で読む値を、明細ごとに読まずにここでまとめて読む(以前は1明細あたり約8回読んでいた)。
    // 判定の順番と文言は明細ごとの検証と同じ。明細の順に判定するので、最初に失敗した明細の文言になる
    const linkedPoItems = lines.flatMap((line) => {
      const poItem = poItemById.get(line.orderItemId);
      return poItem && poItem.itemId && poItem.salesOrderItemId ? [poItem] : [];
    });
    const salesOrderItemIds = linkedPoItems.flatMap((poItem) => (poItem.salesOrderItemId ? [poItem.salesOrderItemId] : []));
    const salesOrderItemById = new Map(
      (await salesOrderRepo.findOrderItemsByIds(salesOrderItemIds)).map((item) => [item.id, item]),
    );
    const [serviceItemIds, receivedRows, shippedRows, accountCodeByItemId] = await Promise.all([
      poRepo.findServiceItemIds([
        ...linkedPoItems.map((poItem) => poItem.itemId),
        ...[...salesOrderItemById.values()].map((item) => item.itemId),
      ]),
      receiptsRepo.getReceivedQuantitiesByOrderItemIds(linkedPoItems.map((poItem) => poItem.id)),
      salesOrderRepo.getShippedQuantitiesByOrderItemIds(salesOrderItemIds),
      findItemAccountCodes(db, linkedPoItems.flatMap((poItem) => (poItem.itemId ? [poItem.itemId] : []))),
    ]);
    const receivedByPoItemId = new Map(receivedRows.map((r) => [r.orderItemId, r.receivedQuantity]));
    const shippedBySalesOrderItemId = new Map(shippedRows.map((r) => [r.salesOrderItemId, r.shippedQuantity]));

    const resolved: Array<{ poItemId: string; salesOrderItemId: string; itemId: string; quantity: number; accountCode: string }> = [];
    for (const line of lines) {
      const poItem = poItemById.get(line.orderItemId);
      if (!poItem) throw new BadRequestError(`発注[${orderId}]に明細[${line.orderItemId}]がありません`);
      if (!poItem.itemId || !poItem.salesOrderItemId) {
        throw new BadRequestError(`発注明細[${line.orderItemId}]は受注明細とつながっていないため、直送完了にできません`);
      }
      const salesOrderItem = salesOrderItemById.get(poItem.salesOrderItemId);
      if (!salesOrderItem || salesOrderItem.salesOrderId !== salesOrder.id) {
        throw new BadRequestError(`発注明細[${line.orderItemId}]は直送する受注[${salesOrder.id}]の明細とつながっていません`);
      }
      // 発注の残数量(入荷済数量を除く)・受注の残数量(出荷済数量を除く)を超えないこと
      await receiptService.validateRemainingQuantity(poItem.id, line.quantity, {
        orderItem: poItem,
        isServiceItem: serviceItemIds.has(poItem.itemId),
        receivedQuantity: receivedByPoItemId.get(poItem.id) || 0,
      });
      await shipmentService.validateRemainingQuantity(salesOrderItem.id, line.quantity, { allowDirectShipment: true }, {
        orderItem: salesOrderItem,
        isServiceItem: !!salesOrderItem.itemId && serviceItemIds.has(salesOrderItem.itemId),
        shippedQuantity: shippedBySalesOrderItemId.get(salesOrderItem.id) || 0,
      });
      if (!accountCodeByItemId.has(poItem.itemId)) throw new NotFoundError(`品目が見つかりません: ${poItem.itemId}`);
      const accountCode = accountCodeByItemId.get(poItem.itemId);
      if (!accountCode) {
        throw new BadRequestError(`品目[${poItem.itemId}]に勘定科目が設定されていないため、直送完了にできません`);
      }
      resolved.push({
        poItemId: poItem.id,
        salesOrderItemId: salesOrderItem.id,
        itemId: poItem.itemId,
        quantity: line.quantity,
        accountCode,
      });
    }

    const operatorId = await this.scope.operatorId();
    const now = new Date();
    const { warehouseId, locationId } = await ensureDirectShipmentWarehouse(db, operatorId, now);
    const memo = input.memo || `直送完了(発注 ${orderId} → 受注 ${salesOrder.id})`;

    const receiptId = await resolveConfiguredDocumentId(
      this.scope.env,
      "receipt",
      (id) => receiptsRepo.findHeaderById(id).then((row) => !!row),
      null,
    );
    const receiptItems = resolved.map(() => ({ id: crypto.randomUUID() }));
    // TSK-017: 承認の申請を作る時は、入庫・出庫と申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、
    // 申請の無い入庫・出庫が残らないように。以前は作ってから申請を作り、作れなければ消していた)
    const workflowEnabled = await isReceivingWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    const workflowTx = workflowEnabled ? recordWritesForBatch(receiptsRepo, db) : null;
    await (workflowTx?.repo ?? receiptsRepo).createReceipt(
      receiptId,
      {
        orderId,
        partnerId: order.partnerId,
        receivedDate: input.completedDate,
        memo,
        items: resolved.map((line) => ({
          orderItemId: line.poItemId,
          itemId: line.itemId,
          warehouseId,
          locationId,
          lotNumber: "NONE",
          quantity: line.quantity,
          inspectionStatus: "PASSED",
        })),
      },
      resolved.map((line, i) => ({ id: receiptItems[i].id, accountCode: line.accountCode })),
      "UNAPPROVED",
      operatorId,
      now,
    );

    const shipmentId = await resolveConfiguredDocumentId(
      this.scope.env,
      "shipment",
      (id) => shipmentsRepo.findHeaderById(id).then((row) => !!row),
      null,
    );
    const shipmentItems: ResolvedShipmentItem[] = resolved.map((line) => ({
      id: crypto.randomUUID(),
      itemId: line.itemId,
      warehouseId,
      locationId,
      lotNumber: "NONE",
      qualityStatus: "NORMAL",
      accountCode: line.accountCode,
      shippedQuantity: line.quantity,
      salesOrderItemId: line.salesOrderItemId,
    }));
    await (workflowTx ? workflowTx.include(shipmentsRepo) : shipmentsRepo).createShipment(
      shipmentId,
      new Date(input.completedDate),
      memo,
      shipmentItems,
      "UNAPPROVED",
      operatorId,
      now,
      salesOrder.partnerId,
      null,
      salesOrder.id,
      null,
      receiptId,
    );

    if (!workflowTx) {
      await confirmDirectShipmentReceipt(db, receiptId, operatorId, now);
      await confirmDirectShipmentOfReceipt(db, receiptId, operatorId, now);
      this.scope.recordAudit("CONFIRM_DIRECT_SHIPMENT", RESOURCE_KEY, receiptId, null, {
        status: "APPROVED",
        orderId,
        salesOrderId: salesOrder.id,
        shipmentId,
      });
      return {
        success: true,
        message: ["承認機能が無効のため、直送完了(入庫・出庫)を確定しました", advanceWarning].filter(Boolean).join(" / "),
        receiptId,
        shipmentId,
      };
    }

    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) throw new BadRequestError("認証情報が確認できません");
    const comment = `直送完了[入庫 ${receiptId} / 出庫 ${shipmentId}](発注 ${orderId} → 受注 ${salesOrder.id})の承認申請`;
    const wfResult = await WorkflowEngine.startWorkflow(
      workflowTx.db,
      {
        targetType: "inventory_stock",
        targetId: receiptId,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: 0,
        comment,
        applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
        flowTarget: INVENTORY_FLOW_TARGETS.RECEIPT,
      },
      this.scope,
    );
    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();
    await finishApprovalSubmission({
      scope: this.scope,
      wfResult,
      comment,
      performedById: applicantUserId,
    });
    this.scope.recordAudit("SUBMIT_DIRECT_SHIPMENT_FOR_APPROVAL", RESOURCE_KEY, receiptId, null, {
      status: "UNAPPROVED",
      orderId,
      salesOrderId: salesOrder.id,
      shipmentId,
    });
    return {
      success: true,
      message: ["直送完了の承認を申請しました", advanceWarning].filter(Boolean).join(" / "),
      receiptId,
      shipmentId,
    };
  }
}

/** 承認待ち(UNAPPROVED)の直送完了の入庫がある発注か */
async function hasPendingDirectCompletion(db: AppDb, orderId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.itemShipmentHeaders.id })
    .from(schema.itemShipmentHeaders)
    .innerJoin(
      schema.itemReceiptHeaders,
      eq(schema.itemReceiptHeaders.id, schema.itemShipmentHeaders.directReceiptHeaderId),
    )
    .where(and(eq(schema.itemReceiptHeaders.orderId, orderId), eq(schema.itemReceiptHeaders.status, "UNAPPROVED")))
    .limit(1);
  return rows.length > 0;
}

async function deleteDirectShipmentRecords(db: AppDb, receiptId: string, shipmentId: string) {
  await db.batch([
    db.delete(schema.itemShipmentItems).where(eq(schema.itemShipmentItems.shipmentHeaderId, shipmentId)),
    db.delete(schema.itemShipmentHeaders).where(eq(schema.itemShipmentHeaders.id, shipmentId)),
    db.delete(schema.itemReceiptItems).where(eq(schema.itemReceiptItems.receiptHeaderId, receiptId)),
    db.delete(schema.itemReceiptHeaders).where(eq(schema.itemReceiptHeaders.id, receiptId)),
  ]);
}

/** 直送完了の入庫を確定する(承認機能が無効の時。承認の確定では inventory-stock.adapter.ts が入庫を確定する) */
async function confirmDirectShipmentReceipt(db: AppDb, receiptId: string, operatorId: string, now: Date) {
  const receiptsRepo = ReceiptsRepository.fromDb(db);
  const items = await receiptsRepo.findItemsByHeaderId(receiptId);
  await StocksService.fromDb(db).applyReceiptItems(
    items.map((item) => ({
      itemId: item.itemId,
      warehouseId: item.warehouseId,
      locationId: item.locationId,
      lotNumber: item.lotNumber,
      accountCode: item.accountCode,
      receivedQuantity: item.receivedQuantity,
      inspectionStatus: item.inspectionStatus,
      qrCodeKey: item.qrCodeKey,
    })),
    receiptId,
    operatorId,
    now,
  );
  await receiptsRepo.updateHeaderStatus(receiptId, "APPROVED");
}
