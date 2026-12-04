import type { RequestScope } from "../../../platform/http/request-scope";
import { assertSalesOrderAdvanceSettled } from "../../../platform/documents/advance-settlement";
import { ResolvedShipmentItem } from "./shipments.repository";
import { CreateShipmentInput } from "./shipments.schema";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { ShipmentInstructionsRepository } from "../shipment-instructions/shipment-instructions.repository";
import { SalesOrderRepository } from "../../sales/orders/sales-order.repository";
import { SalesOrderShipmentService } from "../../sales/orders/sales-order-shipment.service";
import {
  WarehouseStockReservationRepository,
  releaseReservationForShippedQuantity,
} from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { NotFoundError, BadRequestError, ConflictError } from "../../../platform/http/http-error";
import { createDb } from "../../../platform/db/create-db";
import { loadWarehousesById, loadAvailableStocksByLocation } from "../../../platform/inventory/line-lookups";
import { roundQuantity } from "../../../platform/quantity/quantity";

// 出庫の明細の在庫の解決(ロケーション・品目・ロット・品質区分から在庫を1つに決める)と、
// 出庫の確定時の受注の在庫引当の解放。登録(createShipment)と再申請(resubmitShipment)の両方から使う
export class ShipmentsItemResolverService {
  constructor(private scope: RequestScope) {}

  // createShipment/resubmitShipmentの両方から呼ぶ共通のロケーション在庫解決ロジック。
  // Item6 Phase6-4: 明細の倉庫種別(INTERNAL/EXTERNAL)もあわせて返し、呼び出し元が
  // 参照する承認フラグ(自社出庫承認 or 外部倉庫出荷実績反映承認)を選べるようにする。
  // 1伝票内で倉庫種別が混在すると承認フラグの判定が一意にできないため、混在時はエラーとする。
  async resolveShipmentItems(
    input: CreateShipmentInput,
  ): Promise<{
    resolvedItems: ResolvedShipmentItem[];
    warehouseType: string;
    effectivePartnerId: string | null;
    destinationWarehouseId: string | null;
    salesOrderId: string | null;
  }> {
    const db = this.scope.db;
    const warehousesRepo = new WarehousesRepository(this.scope.env.DB);
    const salesOrderRepo = new SalesOrderRepository(this.scope.env.DB);
    const salesOrderShipmentService = new SalesOrderShipmentService(salesOrderRepo);

    if (input.partnerId) {
      const partnersRepo = new PartnersRepository(this.scope.env.DB);
      const partner = await partnersRepo.findById(input.partnerId);
      if (!partner) throw new NotFoundError(`取引先が見つかりません: ${input.partnerId}`);
    }

    // 新規要望(2026-09-23): 倉庫間移動。得意先と移動先倉庫は同時に指定できない(宛先が
    // 一意に決まらなくなるため)
    if (input.partnerId && input.destinationWarehouseId) {
      throw new BadRequestError("得意先と移動先倉庫は同時に指定できません");
    }
    if (input.destinationWarehouseId) {
      const destinationWarehouse = await warehousesRepo.findById(input.destinationWarehouseId);
      if (!destinationWarehouse) {
        throw new NotFoundError(`移動先倉庫が見つかりません: ${input.destinationWarehouseId}`);
      }
    }

    // partnerId未指定でも出荷指示が紐づく場合は指示側の得意先を自動コピーする(納品書発行のため)
    let effectivePartnerId = input.partnerId || null;

    // Item6 Phase6-4: 消込用。出荷指示を指定した場合、発行済み(APPROVED/PARTIALLY_FULFILLED)の
    // 指示であることを検証する(指示のIDだけ存在すればよく、明細内容の一致までは強制しない=
    // 現場の実出荷数を優先する設計)
    if (input.shipmentInstructionId) {
      const instructionsRepo = ShipmentInstructionsRepository.fromDb(db);
      const instruction = await instructionsRepo.findHeaderById(input.shipmentInstructionId);
      if (!instruction) {
        throw new NotFoundError(`出荷指示が見つかりません: ${input.shipmentInstructionId}`);
      }
      if (instruction.status !== "APPROVED" && instruction.status !== "PARTIALLY_FULFILLED") {
        throw new BadRequestError(
          `出荷指示[${input.shipmentInstructionId}]は発行済み状態ではないため実績を紐づけられません(現在の状態: ${instruction.status})`,
        );
      }
      if (!effectivePartnerId) {
        effectivePartnerId = instruction.partnerId;
      }
    }

    // TSK-016: ロケーションの在庫と倉庫は、明細ごとではなく全明細の分をまとめて読む(D1 を使う回数を明細の数によらず一定にする)
    const findAvailableStocks = await loadAvailableStocksByLocation(db, input.items.map((item) => item.locationId));
    const findWarehouse = await loadWarehousesById(
      db,
      input.items.flatMap((item) => findAvailableStocks(item.locationId).map((stock) => stock.warehouseId)),
    );

    const resolvedItems: ResolvedShipmentItem[] = [];
    let warehouseType: string | null = null;
    let salesOrderId: string | null = null;
    for (const item of input.items) {
      const candidates = findAvailableStocks(item.locationId);
      let filtered = candidates.filter((s) => s.itemId === item.itemId);
      if (item.lotNumber) {
        filtered = filtered.filter((s) => s.lotNumber === item.lotNumber);
      }
      if (item.qualityStatus) {
        filtered = filtered.filter((s) => s.qualityStatus === item.qualityStatus);
      }

      if (filtered.length === 0) {
        throw new NotFoundError(
          `指定されたロケーションに出庫可能な在庫が見つかりません(ロケーション:${item.locationId} 品目:${item.itemId})`,
        );
      }
      if (filtered.length > 1) {
        const candidateSummary = filtered
          .map((s) => `品目:${s.itemId} ロット:${s.lotNumber} 品質区分:${s.qualityStatus}`)
          .join(" / ");
        throw new BadRequestError(
          `このロケーションには複数の在庫候補があります。lotNumber/qualityStatusを指定して絞り込んでください(候補: ${candidateSummary})`,
        );
      }

      const stock = filtered[0];
      if (roundQuantity(stock.quantity) < roundQuantity(item.quantity)) {
        throw new ConflictError(
          `出庫数量が在庫残数を超えています(ロケーション:${item.locationId} 在庫残数:${stock.quantity})`,
        );
      }

      const warehouse = findWarehouse(stock.warehouseId);
      const stockWarehouseType = warehouse?.warehouseType || "INTERNAL";
      if (warehouseType === null) {
        warehouseType = stockWarehouseType;
      } else if (warehouseType !== stockWarehouseType) {
        throw new BadRequestError(
          "1件の出庫内で自社倉庫と外部倉庫の明細を混在させることはできません",
        );
      }

      // Item7残課題6: 受注明細に紐づく場合、残数量(受注数量-既出荷数量)を超えていないか
      // 検証する(超過時はエラーでブロックする、ユーザー確認済み)。1件でも紐付けがあれば
      // そのヘッダー全体をその受注の出庫実績として記録する
      if (item.salesOrderItemId) {
        await salesOrderShipmentService.validateRemainingQuantity(item.salesOrderItemId, item.quantity);
        const orderItem = await salesOrderRepo.findOrderItemById(item.salesOrderItemId);
        if (orderItem && salesOrderId && salesOrderId !== orderItem.salesOrderId) {
          throw new BadRequestError("1件の出庫内に異なる受注の明細を混在させることはできません");
        }
        if (orderItem) salesOrderId = orderItem.salesOrderId;
      }

      resolvedItems.push({
        id: crypto.randomUUID(),
        itemId: stock.itemId,
        warehouseId: stock.warehouseId,
        locationId: stock.locationId,
        lotNumber: stock.lotNumber,
        qualityStatus: stock.qualityStatus,
        accountCode: stock.accountCode,
        shippedQuantity: item.quantity,
        salesOrderItemId: item.salesOrderItemId || null,
      });
    }

    // 新規要望(2026-09-23): 移動先倉庫が出庫元倉庫と同じ場合は倉庫間移動として成立しない
    if (
      input.destinationWarehouseId &&
      resolvedItems.some((item) => item.warehouseId === input.destinationWarehouseId)
    ) {
      throw new BadRequestError("移動先倉庫が出庫元倉庫と同じです");
    }

    // REQ-030 手順7: 前受の受注で入金が済んでいない間は、出庫を登録できない
    await assertSalesOrderAdvanceSettled(this.scope.env.DB, salesOrderId, "出庫を登録");
    return {
      resolvedItems,
      warehouseType: warehouseType || "INTERNAL",
      effectivePartnerId,
      destinationWarehouseId: input.destinationWarehouseId || null,
      salesOrderId,
    };
  }

  // Item7残課題6: 出庫実績が確定(在庫が実際に減算)したタイミングで、受注明細に紐づく
  // 明細分だけ在庫引当を解放し、受注のshipment_statusを再計算する。出荷指示の発行時点
  // (在庫は動かない)では呼ばない。承認機能OFFの即時確定・ワークフロー確定の両方から呼ぶ
  async releaseReservationsForShippedItems(
    db: ReturnType<typeof createDb>,
    items: ResolvedShipmentItem[],
    now: Date,
  ) {
    const linkedItems = items.filter((item) => item.salesOrderItemId);
    if (linkedItems.length === 0) return;

    const warehouseReservationRepo = WarehouseStockReservationRepository.fromDb(db);
    const salesOrderRepo = SalesOrderRepository.fromDb(db);
    const salesOrderShipmentService = new SalesOrderShipmentService(salesOrderRepo);

    const affectedOrderIds = new Set<string>();
    for (const item of linkedItems) {
      const orderItem = await salesOrderRepo.findOrderItemById(item.salesOrderItemId!);
      if (!orderItem || !orderItem.itemId) continue;
      await releaseReservationForShippedQuantity(
        warehouseReservationRepo,
        item.salesOrderItemId!,
        orderItem.itemId,
        item.warehouseId,
        item.shippedQuantity,
        now,
      );
      affectedOrderIds.add(orderItem.salesOrderId);
    }
    for (const orderId of affectedOrderIds) {
      await salesOrderShipmentService.recalculateShipmentStatus(orderId);
    }
  }
}
