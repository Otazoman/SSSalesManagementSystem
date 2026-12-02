import { NotFoundError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SortQuery } from "../../../platform/http/sort";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SearchSalesInvoicesQuery } from "./sales-invoice.schema";
import { RESOURCE_KEY } from "./sales-invoice-constants";
import type { AppContext } from "../../../platform/http/app-context";

// 売上の検索・詳細取得・受注からの残数量の取得(書き込みはしない)。sales-invoice-crud.service.ts から分けた
export class SalesInvoiceQueryService {
  private repo: SalesInvoiceRepository;

  constructor(repo: SalesInvoiceRepository) {
    this.repo = repo;
  }

  async searchInvoices(c: AppContext, query: SearchSalesInvoicesQuery, sort?: SortQuery) {
    const result = await this.repo.findInvoices(query, sort);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_SALES_INVOICES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedInvoiceIds: result.map((r) => r.id),
      }),
    );

    return await this.attachFilesToInvoices(result);
  }

  async searchInvoicesPage(
    c: AppContext,
    query: SearchSalesInvoicesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findInvoicesPage(query, params, sort),
      this.repo.countInvoices(query),
    ]);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SEARCH_SALES_INVOICES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
        searchConditions: { ...query },
        viewedRecordCount: result.length,
        matchedInvoiceIds: result.map((r) => r.id),
      }),
    );

    const data = await this.attachFilesToInvoices(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  private async attachFilesToInvoices(
    invoices: Awaited<ReturnType<SalesInvoiceRepository["findInvoices"]>>,
  ) {
    const invoiceIds = invoices.map((i) => i.id);
    if (invoiceIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByInvoiceIds(invoiceIds);
    return invoices.map((inv) => ({
      ...inv,
      attachments: allAttachments.filter((att) => att.salesInvoiceId === inv.id),
    }));
  }

  // Item8: フロントの「受注から選択」ピッカー用。受注の各明細について、会社設定
  // (is_sales_invoice_requires_shipment)に応じた基準数量(受注数量/出荷済数量)と
  // 既売上済数量(APPROVED、RETURN分は減算)から残数量を計算して返す
  async getOrderInvoiceProgress(c: AppContext, salesOrderId: string) {
    const order = await this.repo.findSalesOrderById(salesOrderId);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");

    const items = await this.repo.findSalesOrderItems(salesOrderId);
    const itemIds = items.map((i: any) => i.id);

    const settings = (await getCompanySettings(c.env.COMPANY_SETTINGS)) ?? {};
    const requiresShipment = settings.is_sales_invoice_requires_shipment === true;

    const [shippedRows, invoicedByOrderItem] = await Promise.all([
      requiresShipment
        ? this.repo.getShippedQuantitiesByOrderItemIds(itemIds)
        : Promise.resolve([]),
      this.repo.getInvoicedQuantitiesByOrderItemIds(itemIds),
    ]);
    const shippedByOrderItem = new Map(
      shippedRows.map((r) => [r.salesOrderItemId, r.shippedQuantity]),
    );

    // BUG-065: サービス品目(役務)は出荷しないため、設定に関わらず受注数量を基準にする
    const serviceItemIds = await this.repo.findServiceItemIds(items.map((item: any) => item.itemId));
    return items.map((item: any) => {
      // REQ-011(1): 品目マスタに無い明細(直接入力)も、出荷しないため受注数量を基準にする
      const usesFulfilled = requiresShipment && item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId);
      const basisQuantity = usesFulfilled
        ? shippedByOrderItem.get(item.id) || 0
        : item.quantity;
      const invoicedQuantity = invoicedByOrderItem.get(item.id) || 0;
      return {
        salesOrderItemId: item.id,
        itemId: item.itemId,
        itemName: item.itemName,
        inputType: item.inputType,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unitCode: item.unitCode,
        taxCategoryCode: item.taxCategoryCode,
        accountCode: item.accountCode,
        basisQuantity,
        invoicedQuantity,
        remainingQuantity: Math.max(roundQuantity(basisQuantity - invoicedQuantity), 0),
        basis: usesFulfilled ? "SHIPPED" : "ORDERED",
      };
    });
  }

  async getInvoiceDetail(c: AppContext, id: string) {
    const header = await this.repo.findInvoiceById(id);
    if (!header) return null;

    const items = await this.repo.findInvoiceItems(id);
    const rawAttachments = await this.repo.findInvoiceAttachments(id);

    const baseUrl = new URL(c.req.url).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/sales-invoices/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    return { ...header, items, attachments };
  }
}
