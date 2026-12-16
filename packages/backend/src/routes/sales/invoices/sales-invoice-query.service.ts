import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import type { RequestScope } from "../../../platform/http/request-scope";
import { NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { findPendingUpdateTargetIds } from "../../../platform/documents/pending-approval-request";
import { SortQuery } from "../../../platform/http/sort";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SearchSalesInvoicesQuery } from "./sales-invoice.schema";
import { RESOURCE_KEY } from "./sales-invoice-constants";

// 売上の検索・詳細取得・受注からの残数量の取得(書き込みはしない)。sales-invoice-crud.service.ts から分けた
export class SalesInvoiceQueryService {
  private repo: SalesInvoiceRepository;

  constructor(repo: SalesInvoiceRepository, private scope: RequestScope) {
    this.repo = repo;
  }

  async searchInvoices(query: SearchSalesInvoicesQuery, sort?: SortQuery) {
    const result = await this.repo.findInvoices(query, sort);

    this.scope.recordAudit("SEARCH_SALES_INVOICES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedInvoiceIds: result.map((r) => r.id),
    });

    return await this.attachFilesToInvoices(result);
  }

  async searchInvoicesPage(
    query: SearchSalesInvoicesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findInvoicesPage(query, params, sort),
      this.repo.countInvoices(query),
    ]);

    this.scope.recordAudit("SEARCH_SALES_INVOICES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedInvoiceIds: result.map((r) => r.id),
    });

    const data = await this.attachFilesToInvoices(result);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async searchInvoicesAll(query: SearchSalesInvoicesQuery) {
    const result = assertBulkSelectLimit(await this.repo.findInvoicesPage(query, BULK_SELECT_FETCH));

    this.scope.recordAudit("SEARCH_SALES_INVOICES_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
      matchedInvoiceIds: result.map((r) => r.id),
    });

    return { items: await this.attachFilesToInvoices(result) };
  }

  private async attachFilesToInvoices(
    invoices: Awaited<ReturnType<SalesInvoiceRepository["findInvoices"]>>,
  ) {
    const invoiceIds = invoices.map((i) => i.id);
    if (invoiceIds.length === 0) return [];

    const allAttachments = await this.repo.findAttachmentsByInvoiceIds(invoiceIds);
    // BUG-161: 伝票ごとに全添付を絞り込むと件数の2乗に比例するため、添付を伝票IDごとに1回で振り分ける
    const attachmentsByDocId = new Map<string, typeof allAttachments>();
    for (const att of allAttachments) {
      const list = attachmentsByDocId.get(att.salesInvoiceId) ?? [];
      list.push(att);
      attachmentsByDocId.set(att.salesInvoiceId, list);
    }
    // BUG-158: 変更申請が承認待ちの売上を、一覧で「変更申請中」と表示するための印(問い合わせは1回)
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_invoices", invoiceIds);
    return invoices.map((inv) => ({
      ...inv,
      attachments: attachmentsByDocId.get(inv.id) ?? [],
      hasPendingUpdateRequest: pendingIds.has(inv.id),
    }));
  }

  // Item8: フロントの「受注から選択」ピッカー用。受注の各明細について、会社設定
  // (is_sales_invoice_requires_shipment)に応じた基準数量(受注数量/出荷済数量)と
  // 既売上済数量(APPROVED、RETURN分は減算)から残数量を計算して返す
  async getOrderInvoiceProgress(salesOrderId: string) {
    const order = await this.repo.findSalesOrderById(salesOrderId);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");

    const items = await this.repo.findSalesOrderItems(salesOrderId);
    const itemIds = items.map((i) => i.id);

    const settings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};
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
    const serviceItemIds = await this.repo.findServiceItemIds(
      items.map((item) => item.itemId).filter((id): id is string => !!id),
    );
    return items.map((item) => {
      // REQ-011(1): 品目マスタに無い明細(直接入力)も、出荷しないため受注数量を基準にする
      const usesFulfilled = requiresShipment && item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId ?? "");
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

  async getInvoiceDetail(id: string) {
    const header = await this.repo.findInvoiceById(id);
    if (!header) return null;

    const items = await this.repo.findInvoiceItems(id);
    const rawAttachments = await this.repo.findInvoiceAttachments(id);

    const baseUrl = new URL(this.scope.requestUrl).origin;
    const attachments = rawAttachments.map((att) => {
      let downloadUrl = att.externalUrl || null;
      if (att.storageType === "R2" && att.attachmentR2Path) {
        downloadUrl = `${baseUrl}/api/sales-invoices/download/${id}/${att.id}`;
      }
      return { ...att, downloadUrl };
    });

    // BUG-158: 変更申請が承認待ちか
    const pendingIds = await findPendingUpdateTargetIds(this.scope.db, "sales_invoices", [id]);
    return { ...header, items, attachments, hasPendingUpdateRequest: pendingIds.has(id) };
  }
}
