import { findAdvancePaymentOfOrder } from "../../../platform/documents/advance-settlement";
import { PurchaseOrderRepository } from "./purchase-order.repository";
import { RESOURCE_KEY } from "./purchase-order-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SearchOrdersQuery } from "./purchase-order.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";

// 役割: 発注の一覧・詳細(読み取りのみ)
export class PurchaseOrderQueryService {
  private repo: PurchaseOrderRepository;

  constructor(repo: PurchaseOrderRepository) {
    this.repo = repo;
  }

  async searchOrders(c: AppContext, query: SearchOrdersQuery, sort?: SortQuery) {
    const result = await this.repo.findOrders(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_PURCHASE_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
      }),
    );

    return await this.attachFilesToOrders(result);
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
      logAuditEvent(c, "SEARCH_PURCHASE_ORDERS_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
      }),
    );

    const data = await this.attachFilesToOrders(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToOrders(
    orders: Awaited<ReturnType<PurchaseOrderRepository["findOrders"]>>,
  ) {
    const ids = orders.map((o) => o.id);
    if (ids.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByOrderIds(ids);
    return orders.map((o) => ({
      ...o,
      attachments: allAttachments.filter((att) => att.orderId === o.id),
    }));
  }

  async getOrderDetail(c: AppContext, id: string) {
    const header = await this.repo.findOrderById(id);
    if (!header) return null;

    const items = await this.repo.findOrderItems(id);
    const rawAttachments = await this.repo.findOrderAttachments(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => ({
      ...att,
      downloadUrl:
        att.externalUrl ||
        (att.storageType === "R2" && att.attachmentR2Path
          ? `${baseUrl}/api/purchase-orders/download/${id}/${att.id}`
          : null),
    }));

    // REQ-030 手順6: 前払の支払(作っていれば、番号・状態・消込の状況)
    const advance = await findAdvancePaymentOfOrder(c.env.DB, id);
    const advancePayment = advance
      ? {
          id: advance.id,
          status: advance.status,
          totalAmount: advance.totalAmount,
          reconciledAmount: advance.reconciledAmount,
          reconciliationStatus: advance.reconciliationStatus,
        }
      : null;
    return { ...header, items, attachments, advancePayment };
  }
}
