import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import { NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { findAdvanceBillingOfOrder } from "../../../platform/documents/advance-settlement";
import { findPendingUpdateTargetIds } from "../../../platform/documents/pending-approval-request";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { assertQuoteNotLost } from "../quotes/quote-lost.service";
import { SortQuery } from "../../../platform/http/sort";
import { SalesOrderRepository } from "./sales-order.repository";
import { SearchOrdersQuery } from "./sales-order.schema";
import { RESOURCE_KEY } from "./sales-order-constants";
import type { RequestScope } from "../../../platform/http/request-scope";

// 受注の検索・詳細取得・見積からの受注作成の参照(書き込みはしない)
export class SalesOrderQueryService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async searchOrders(query: SearchOrdersQuery, sort?: SortQuery) {
    const result = await this.repo.findOrders(query, sort);

    this.scope.recordAudit("SEARCH_SALES_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedOrderIds: result.map((o) => o.id),
    });

    return await this.attachFilesToOrders(result);
  }

  // Item9 Phase6: 欠品自動提案①(受注紐付け方式)。承認済み受注を横断した欠品明細のフラット一覧
  async getBackorderedItems() {
    const result = await this.repo.findBackorderedItemsAcrossOrders();

    this.scope.recordAudit("SEARCH_SALES_ORDERS_BACKORDERED_ITEMS", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      viewedRecordCount: result.length,
    });

    return result;
  }

  async searchOrdersPage(
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findOrdersPage(query, params, sort),
      this.repo.countOrders(query),
    ]);

    this.scope.recordAudit("SEARCH_SALES_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedOrderIds: result.map((o) => o.id),
    });

    const data = await this.attachFilesToOrders(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async searchOrdersAll(query: SearchOrdersQuery) {
    const result = assertBulkSelectLimit(await this.repo.findOrdersPage(query, BULK_SELECT_FETCH));

    this.scope.recordAudit("SEARCH_SALES_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedOrderIds: result.map((o) => o.id),
    });

    return { items: await this.attachFilesToOrders(result) };
  }

  private async attachFilesToOrders(
    orders: Awaited<ReturnType<SalesOrderRepository["findOrders"]>>,
  ) {
    const orderIds = orders.map((o) => o.id);
    if (orderIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByOrderIds(orderIds);
    // BUG-161: 伝票ごとに全添付を絞り込むと件数の2乗に比例するため、添付を伝票IDごとに1回で振り分ける
    const attachmentsByDocId = new Map<string, typeof allAttachments>();
    for (const att of allAttachments) {
      const list = attachmentsByDocId.get(att.salesOrderId) ?? [];
      list.push(att);
      attachmentsByDocId.set(att.salesOrderId, list);
    }
    // BUG-158: 変更申請が承認待ちの受注を、一覧で「変更申請中」と表示するための印(問い合わせは1回)
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_orders", orderIds);
    return orders.map((o) => ({
      ...o,
      attachments: attachmentsByDocId.get(o.id) ?? [],
      hasPendingUpdateRequest: pendingIds.has(o.id),
    }));
  }

  async getOrderDetail(id: string) {
    const header = await this.repo.findOrderById(id);
    if (!header) return null;

    const items = await this.repo.findOrderItems(id);
    const rawAttachments = await this.repo.findOrderAttachments(id);

    const baseUrl = new URL(this.scope.requestUrl).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/sales-orders/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    // REQ-030 手順6: 前受請求(作っていれば、番号・状態・消込の状況)
    const advance = await findAdvanceBillingOfOrder(this.scope.env.DB, id);
    const advanceBilling = advance
      ? {
          id: advance.id,
          status: advance.status,
          totalAmount: advance.totalAmount,
          reconciledAmount: advance.reconciledAmount,
          reconciliationStatus: advance.reconciliationStatus,
        }
      : null;
    // BUG-158: 変更申請が承認待ちか
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_orders", [id]);
    return { ...header, items, attachments, advanceBilling, hasPendingUpdateRequest: pendingIds.has(id) };
  }

  // BUG-059: 見積から受注を作成する画面用。見積明細ごとの受注済み数量・残数量を返す
  // (分割受注は認めるため、残数量を超える受注も妨げない。画面で二重受注に気づけるようにするための表示用)
  async getQuoteOrderProgress(quoteId: string) {
    const quote = await this.repo.findQuoteForOrderCreation(quoteId);
    if (!quote) throw new NotFoundError("対象の見積が見つかりません");
    // REQ-015: 失注の見積からは受注を作れない
    assertQuoteNotLost(quote, "受注にすることは");
    const quoteItems = await this.repo.findQuoteItemsForOrderCreation(quoteId);
    const ordered = await this.repo.getOrderedQuantitiesByQuoteItemIds(quoteItems.map((i) => i.id));
    return quoteItems.map((item) => {
      const orderedQuantity = ordered.get(item.id) ?? 0;
      return {
        quoteItemId: item.id,
        quantity: item.quantity,
        orderedQuantity,
        remainingQuantity: Math.max(roundQuantity(item.quantity - orderedQuantity), 0),
      };
    });
  }
}
