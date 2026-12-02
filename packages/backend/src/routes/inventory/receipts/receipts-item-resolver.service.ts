import { ReceiptsRepository } from "./receipts.repository";
import { CreateReceiptInput } from "./receipts.schema";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { ReceiptInstructionsRepository } from "../receipt-instructions/receipt-instructions.repository";
import { PurchaseOrderRepository } from "../../purchase/orders/purchase-order.repository";
import { PurchaseOrderReceiptService } from "../../purchase/orders/purchase-order-receipt.service";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { createDb } from "../../../platform/db/create-db";
import { loadItemsById, loadWarehousesById, loadLocationsById, loadAccountsByCode } from "../../../platform/inventory/line-lookups";
import { assertTransferReceiptLine } from "../transfers/transfers.ledger";
import type { AppContext } from "../../../platform/http/app-context";

// 入庫の明細の検証と勘定科目の解決(品目・倉庫・ロケーション・発注の残数量など)。
// 登録(createReceipt)と再申請(resubmitReceipt)の両方から使う
export class ReceiptsItemResolverService {
  constructor(private repo: ReceiptsRepository) {}

  // createReceipt/resubmitReceiptの両方から呼ぶ共通の明細検証+勘定科目解決ロジック。
  // Item6 Phase6-4: 明細の倉庫種別(INTERNAL/EXTERNAL)もあわせて返し、呼び出し元が
  // 参照する承認フラグ(自社入庫承認 or 外部倉庫入荷実績反映承認)を選べるようにする。
  // 1伝票内で倉庫種別が混在すると承認フラグの判定が一意にできないため、混在時はエラーとする。
  async validateAndResolveItems(c: AppContext, input: CreateReceiptInput) {
    const warehousesRepo = new WarehousesRepository(c.env.DB);

    if (input.partnerId) {
      const partnersRepo = new PartnersRepository(c.env.DB);
      const partner = await partnersRepo.findById(input.partnerId);
      if (!partner) throw new NotFoundError(`取引先が見つかりません: ${input.partnerId}`);
    }

    // 新規要望(2026-09-23): 倉庫間移動。仕入先と移動元倉庫は同時に指定できない(仕入元が
    // 一意に決まらなくなるため)
    if (input.partnerId && input.sourceWarehouseId) {
      throw new BadRequestError("仕入先と移動元倉庫は同時に指定できません");
    }
    if (input.sourceWarehouseId) {
      const sourceWarehouse = await warehousesRepo.findById(input.sourceWarehouseId);
      if (!sourceWarehouse) {
        throw new NotFoundError(`移動元倉庫が見つかりません: ${input.sourceWarehouseId}`);
      }
    }

    // 入荷指示を指定した場合、発行済み(APPROVED/PARTIALLY_FULFILLED)の指示であることを検証し、
    // partnerId未指定なら指示側の仕入先を自動コピーする(明細内容の一致までは強制しない)
    let effectivePartnerId = input.partnerId || null;
    // BUG-071: 発注から作った入荷指示から入庫する場合、入庫の発注は入荷指示の発注にする(未指定の場合)
    let effectiveOrderId = input.orderId || null;
    if (input.receiptInstructionId) {
      const db = createDb(c.env.DB);
      const instructionsRepo = ReceiptInstructionsRepository.fromDb(db);
      const instruction = await instructionsRepo.findHeaderById(input.receiptInstructionId);
      if (!instruction) {
        throw new NotFoundError(`入荷指示が見つかりません: ${input.receiptInstructionId}`);
      }
      if (instruction.status !== "APPROVED" && instruction.status !== "PARTIALLY_FULFILLED") {
        throw new BadRequestError(
          `入荷指示[${input.receiptInstructionId}]は発行済み状態ではないため実績を紐づけられません(現在の状態: ${instruction.status})`,
        );
      }
      if (!effectivePartnerId) {
        effectivePartnerId = instruction.partnerId;
      }
      if (!effectiveOrderId && instruction.orderId) {
        effectiveOrderId = instruction.orderId;
      }
    }

    // BUG-070: 発注を指定した場合、仕入先は発注の仕入先とする(未指定なら発注からコピーする)。
    // 仕入先が空のままだと、検収書・入庫の仕入先での検索・仕入計上の対象検収に出てこないため。
    // 仕入先・移動元倉庫と同じく、発注と移動元倉庫は同時に指定できない(BUG-078)
    if (effectiveOrderId) {
      if (input.sourceWarehouseId) {
        throw new BadRequestError("発注と移動元倉庫は同時に指定できません");
      }
      const order = await PurchaseOrderRepository.fromDb(createDb(c.env.DB)).findOrderById(effectiveOrderId);
      if (!order) throw new NotFoundError(`発注が見つかりません: ${effectiveOrderId}`);
      if (input.partnerId && input.partnerId !== order.partnerId) {
        throw new BadRequestError(
          `入庫の仕入先[${input.partnerId}]が、発注[${effectiveOrderId}]の仕入先[${order.partnerId}]と異なります`,
        );
      }
      effectivePartnerId = order.partnerId;
    }

    // Item9: 「発注から選ぶ」で紐付けた明細は、発注数量の残数量を超えていないか検証する
    // (受注→出荷指示/出庫のvalidateRemainingQuantityと同じ方針)
    const purchaseOrderReceiptService = new PurchaseOrderReceiptService(
      PurchaseOrderRepository.fromDb(createDb(c.env.DB)),
      this.repo,
    );

    // TSK-016: 品目・倉庫・ロケーション・勘定科目は、明細ごとではなく全明細の分をまとめて読む(D1 を使う回数を明細の数によらず一定にする)
    const lookupDb = createDb(c.env.DB);
    const findProduct = await loadItemsById(lookupDb, input.items.map((item) => item.itemId));
    const findWarehouse = await loadWarehousesById(lookupDb, input.items.map((item) => item.warehouseId));
    const findLocation = await loadLocationsById(lookupDb, input.items.map((item) => item.locationId));
    const findAccount = await loadAccountsByCode(
      lookupDb,
      input.items.map((item) => item.accountCode || findProduct(item.itemId)?.accountCode || "").filter((code) => code !== ""),
    );

    const resolvedItems: Array<{ id: string; accountCode: string }> = [];
    let warehouseType: string | null = null;
    for (const item of input.items) {
      if (item.orderItemId) {
        await purchaseOrderReceiptService.validateRemainingQuantity(item.orderItemId, item.quantity);
      }
      // REQ-006: 倉庫間移動の入庫は、輸送中の残りを超えないこと
      if (item.stockTransferItemId) {
        await assertTransferReceiptLine(createDb(c.env.DB), {
          stockTransferItemId: item.stockTransferItemId,
          itemId: item.itemId,
          warehouseId: item.warehouseId,
          quantity: item.quantity,
        });
      }

      const product = findProduct(item.itemId);
      if (!product) throw new NotFoundError(`品目が見つかりません: ${item.itemId}`);

      const warehouse = findWarehouse(item.warehouseId);
      if (!warehouse) throw new NotFoundError(`倉庫が見つかりません: ${item.warehouseId}`);
      if (warehouseType === null) {
        warehouseType = warehouse.warehouseType;
      } else if (warehouseType !== warehouse.warehouseType) {
        throw new BadRequestError(
          "1件の入庫内で自社倉庫と外部倉庫の明細を混在させることはできません",
        );
      }

      const location = findLocation(item.locationId);
      if (!location) throw new NotFoundError(`ロケーションが見つかりません: ${item.locationId}`);

      const accountCode = item.accountCode || product.accountCode;
      if (!accountCode) {
        throw new BadRequestError(
          `勘定科目コードを解決できません(品目:${item.itemId})。品目マスタに規定の勘定科目が未設定の場合は明示的に指定してください`,
        );
      }
      const account = findAccount(accountCode);
      if (!account) throw new NotFoundError(`勘定科目が見つかりません: ${accountCode}`);

      resolvedItems.push({ id: crypto.randomUUID(), accountCode });
    }

    // 新規要望(2026-09-23): 移動元倉庫が入庫先倉庫と同じ場合は倉庫間移動として成立しない
    if (
      input.sourceWarehouseId &&
      input.items.some((item) => item.warehouseId === input.sourceWarehouseId)
    ) {
      throw new BadRequestError("移動元倉庫が入庫先倉庫と同じです");
    }

    return {
      resolvedItems,
      warehouseType: warehouseType || "INTERNAL",
      effectivePartnerId,
      effectiveOrderId,
    };
  }
}
