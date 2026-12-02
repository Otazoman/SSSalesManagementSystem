import { NotFoundError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { findAdvanceBillingOfOrder } from "../../../platform/documents/advance-settlement";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { assertQuoteNotLost } from "../quotes/quote-lost.service";
import { SortQuery } from "../../../platform/http/sort";
import { SalesOrderRepository } from "./sales-order.repository";
import { SearchOrdersQuery } from "./sales-order.schema";
import { RESOURCE_KEY } from "./sales-order-constants";
import type { AppContext } from "../../../platform/http/app-context";

// 受注の検索・詳細取得・見積からの受注作成の参照(書き込みはしない)
export class SalesOrderQueryService {
  private repo: SalesOrderRepository;

  constructor(repo: SalesOrderRepository) {
    this.repo = repo;
  }

  async searchOrders(c: AppContext, query: SearchOrdersQuery, sort?: SortQuery) {
    const result = await this.repo.findOrders(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_SALES_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedOrderIds: result.map((o) => o.id),
      }),
    );

    return await this.attachFilesToOrders(result);
  }

  // Item9 Phase6: 欠品自動提案①(受注紐付け方式)。承認済み受注を横断した欠品明細のフラット一覧
  async getBackorderedItems(c: AppContext) {
    const result = await this.repo.findBackorderedItemsAcrossOrders();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_SALES_ORDERS_BACKORDERED_ITEMS", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        viewedRecordCount: result.length,
      }),
    );

    return result;
  }

  async searchOrdersPage(
    c: AppContext,
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findOrdersPage(query, params, sort),
      this.repo.countOrders(query),
    ]);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_SALES_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedOrderIds: result.map((o) => o.id),
      }),
    );

    const data = await this.attachFilesToOrders(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToOrders(
    orders: Awaited<ReturnType<SalesOrderRepository["findOrders"]>>,
  ) {
    const orderIds = orders.map((o) => o.id);
    if (orderIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByOrderIds(orderIds);
    return orders.map((o) => ({
      ...o,
      attachments: allAttachments.filter((att) => att.salesOrderId === o.id),
    }));
  }

  async getOrderDetail(c: AppContext, id: string) {
    const header = await this.repo.findOrderById(id);
    if (!header) return null;

    const items = await this.repo.findOrderItems(id);
    const rawAttachments = await this.repo.findOrderAttachments(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/sales-orders/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    // REQ-030 手順6: 前受請求(作っていれば、番号・状態・消込の状況)
    const advance = await findAdvanceBillingOfOrder(c.env.DB, id);
    const advanceBilling = advance
      ? {
          id: advance.id,
          status: advance.status,
          totalAmount: advance.totalAmount,
          reconciledAmount: advance.reconciledAmount,
          reconciliationStatus: advance.reconciliationStatus,
        }
      : null;
    return { ...header, items, attachments, advanceBilling };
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
