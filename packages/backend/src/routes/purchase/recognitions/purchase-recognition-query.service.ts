import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { SearchPurchaseRecognitionsQuery } from "./purchase-recognition.schema";
import { SortQuery } from "../../../platform/http/sort";
import { roundQuantity } from "../../../platform/quantity/quantity";
import type { AppContext } from "../../../platform/http/app-context";

// 役割: 仕入の一覧・詳細・発注から選ぶ時の残数量の取得(読み取りのみ)
export class PurchaseRecognitionQueryService {
  private repo: PurchaseRecognitionRepository;

  constructor(repo: PurchaseRecognitionRepository) {
    this.repo = repo;
  }

  async searchRecognitions(c: AppContext, query: SearchPurchaseRecognitionsQuery, sort?: SortQuery) {
    const result = await this.repo.findRecognitions(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(
        c,
        "SEARCH_PURCHASE_RECOGNITIONS_LIST",
        RESOURCE_KEY,
        "SEARCH_OPERATION",
        null,
        {
          searchConditions: { ...query },
          viewedRecordCount: result.length,
          matchedRecognitionIds: result.map((r) => r.id),
        },
      ),
    );

    return await this.attachFilesToRecognitions(result);
  }

  async searchRecognitionsPage(
    c: AppContext,
    query: SearchPurchaseRecognitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findRecognitionsPage(query, params, sort),
      this.repo.countRecognitions(query),
    ]);

    c.executionCtx.waitUntil(
      logAuditEvent(
        c,
        "SEARCH_PURCHASE_RECOGNITIONS_LIST",
        RESOURCE_KEY,
        "SEARCH_OPERATION",
        null,
        {
          searchConditions: { ...query },
          viewedRecordCount: result.length,
          matchedRecognitionIds: result.map((r) => r.id),
        },
      ),
    );

    const data = await this.attachFilesToRecognitions(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToRecognitions(
    recognitions: Awaited<ReturnType<PurchaseRecognitionRepository["findRecognitions"]>>,
  ) {
    const recognitionIds = recognitions.map((r) => r.id);
    if (recognitionIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByRecognitionIds(recognitionIds);
    return recognitions.map((rec) => ({
      ...rec,
      attachments: allAttachments.filter((att) => att.purchaseRecognitionId === rec.id),
    }));
  }

  // Item10: フロントの「発注から選択」ピッカー用。発注の各明細について、会社設定
  // (is_purchase_recognition_requires_receipt)に応じた基準数量(発注数量/入荷済数量)と
  // 既仕入済数量(APPROVED、RETURN分は減算)から残数量を計算して返す
  async getOrderRecognitionProgress(c: AppContext, orderId: string) {
    const order = await this.repo.findOrderById(orderId);
    if (!order) throw new NotFoundError("対象の発注が見つかりません");

    const items = await this.repo.findOrderItems(orderId);
    const itemIds = items.map((i: any) => i.id);

    const settings = (await getCompanySettings(c.env.COMPANY_SETTINGS)) ?? {};
    const requiresReceipt = settings.is_purchase_recognition_requires_receipt === true;

    const [receivedRows, recognizedByOrderItem] = await Promise.all([
      requiresReceipt
        ? this.repo.getReceivedQuantitiesByOrderItemIds(itemIds)
        : Promise.resolve([]),
      this.repo.getRecognizedQuantitiesByOrderItemIds(itemIds),
    ]);
    const receivedByOrderItem = new Map(
      receivedRows.map((r) => [r.orderItemId, r.receivedQuantity]),
    );

    // BUG-065: サービス品目(役務)は入荷しないため、設定に関わらず発注数量を基準にする
    const serviceItemIds = await this.repo.findServiceItemIds(items.map((item: any) => item.itemId));
    return items.map((item: any) => {
      // REQ-011(1): 品目マスタに無い明細(直接入力)も、入荷しないため発注数量を基準にする
      const usesFulfilled = requiresReceipt && item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId);
      const basisQuantity = usesFulfilled
        ? receivedByOrderItem.get(item.id) || 0
        : item.quantity;
      const recognizedQuantity = recognizedByOrderItem.get(item.id) || 0;
      return {
        sourceOrderItemId: item.id,
        itemId: item.itemId,
        itemName: item.itemName,
        inputType: item.inputType,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unitCode: item.unitCode,
        taxCategoryCode: item.taxCategoryCode,
        accountCode: item.accountCode,
        basisQuantity,
        recognizedQuantity,
        remainingQuantity: Math.max(roundQuantity(basisQuantity - recognizedQuantity), 0),
        basis: usesFulfilled ? "RECEIVED" : "ORDERED",
      };
    });
  }

  async getRecognitionDetail(c: AppContext, id: string) {
    const header = await this.repo.findRecognitionById(id);
    if (!header) return null;

    const items = await this.repo.findRecognitionItems(id);
    const rawAttachments = await this.repo.findRecognitionAttachments(id);
    const receiptIds = await this.repo.findReceiptLinkIds(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/purchase-recognitions/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    return { ...header, items, attachments, receiptIds };
  }
}
