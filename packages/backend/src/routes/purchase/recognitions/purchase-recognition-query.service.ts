import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { SearchPurchaseRecognitionsQuery } from "./purchase-recognition.schema";
import { SortQuery } from "../../../platform/http/sort";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { findPendingUpdateTargetIds } from "../../../platform/documents/pending-approval-request";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の一覧・詳細・発注から選ぶ時の残数量の取得(読み取りのみ)
export class PurchaseRecognitionQueryService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async searchRecognitions(query: SearchPurchaseRecognitionsQuery, sort?: SortQuery) {
    const result = await this.repo.findRecognitions(query, sort);

    this.scope.recordAudit(
      "SEARCH_PURCHASE_RECOGNITIONS_LIST",
      RESOURCE_KEY,
      "SEARCH_OPERATION",
      null,
      {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedRecognitionIds: result.map((r) => r.id),
      },
    );

    return await this.attachFilesToRecognitions(result);
  }

  async searchRecognitionsPage(
    query: SearchPurchaseRecognitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findRecognitionsPage(query, params, sort),
      this.repo.countRecognitions(query),
    ]);

    this.scope.recordAudit(
      "SEARCH_PURCHASE_RECOGNITIONS_LIST",
      RESOURCE_KEY,
      "SEARCH_OPERATION",
      null,
      {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedRecognitionIds: result.map((r) => r.id),
      },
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
    // BUG-161: 伝票ごとに全添付を絞り込むと件数の2乗に比例するため、添付を伝票IDごとに1回で振り分ける
    const attachmentsByDocId = new Map<string, typeof allAttachments>();
    for (const att of allAttachments) {
      const list = attachmentsByDocId.get(att.purchaseRecognitionId) ?? [];
      list.push(att);
      attachmentsByDocId.set(att.purchaseRecognitionId, list);
    }
    // BUG-158: 変更申請が承認待ちの仕入を、一覧で「変更申請中」と表示するための印(問い合わせは1回)
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "purchase_recognitions", recognitionIds);
    return recognitions.map((rec) => ({
      ...rec,
      attachments: attachmentsByDocId.get(rec.id) ?? [],
      hasPendingUpdateRequest: pendingIds.has(rec.id),
    }));
  }

  // Item10: フロントの「発注から選択」ピッカー用。発注の各明細について、会社設定
  // (is_purchase_recognition_requires_receipt)に応じた基準数量(発注数量/入荷済数量)と
  // 既仕入済数量(APPROVED、RETURN分は減算)から残数量を計算して返す
  async getOrderRecognitionProgress(orderId: string) {
    const order = await this.repo.findOrderById(orderId);
    if (!order) throw new NotFoundError("対象の発注が見つかりません");

    const items = await this.repo.findOrderItems(orderId);
    const itemIds = items.map((i) => i.id);

    const settings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};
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
    const serviceItemIds = await this.repo.findServiceItemIds(
      items.map((item) => item.itemId).filter((id): id is string => !!id),
    );
    return items.map((item) => {
      // REQ-011(1): 品目マスタに無い明細(直接入力)も、入荷しないため発注数量を基準にする
      const usesFulfilled = requiresReceipt && item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId ?? "");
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

  async getRecognitionDetail(id: string) {
    const header = await this.repo.findRecognitionById(id);
    if (!header) return null;

    const items = await this.repo.findRecognitionItems(id);
    const rawAttachments = await this.repo.findRecognitionAttachments(id);
    const receiptIds = await this.repo.findReceiptLinkIds(id);

    const baseUrl = new URL(this.scope.requestUrl).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/purchase-recognitions/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    // BUG-158: 変更申請が承認待ちか
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "purchase_recognitions", [id]);
    return { ...header, items, attachments, receiptIds, hasPendingUpdateRequest: pendingIds.has(id) };
  }
}
