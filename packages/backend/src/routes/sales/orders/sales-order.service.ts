import { SalesOrderRepository } from "./sales-order.repository";
import { SearchOrdersQuery, SalesOrderPayload, BulkSendEmailInput } from "./sales-order.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SalesOrderCrudService } from "./sales-order-crud.service";
import { SalesOrderQueryService } from "./sales-order-query.service";
import { SalesOrderDeleteService } from "./sales-order-delete.service";
import { SalesOrderApprovalService } from "./sales-order-approval.service";
import { SalesOrderStockService } from "./sales-order-stock.service";
import { SalesOrderCsvService } from "./sales-order-csv.service";
import { SalesOrderPdfService } from "./sales-order-pdf.service";
import { SalesOrderDownloadService } from "./sales-order-download.service";
import { SalesOrderMailService } from "./sales-order-mail.service";
import { SalesOrderShipmentService } from "./sales-order-shipment.service";
import { SalesOrderBulkShipmentService } from "./sales-order-bulk-shipment.service";
import { WarehouseStockReservationRepository } from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item7: quote.service.tsと同じ薄いファサード方針
export class SalesOrderService {
  private crud: SalesOrderCrudService;
  private query: SalesOrderQueryService;
  private deletion: SalesOrderDeleteService;
  private approval: SalesOrderApprovalService;
  private stock: SalesOrderStockService;
  private csv: SalesOrderCsvService;
  private pdf: SalesOrderPdfService;
  private download: SalesOrderDownloadService;
  private mail: SalesOrderMailService;
  private shipment: SalesOrderShipmentService;
  private bulkShipment: SalesOrderBulkShipmentService;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.crud = new SalesOrderCrudService(repo, scope);
    this.query = new SalesOrderQueryService(repo);
    this.deletion = new SalesOrderDeleteService(repo, scope);
    this.approval = new SalesOrderApprovalService(repo, scope);
    this.stock = new SalesOrderStockService(repo);
    this.csv = new SalesOrderCsvService(repo, scope);
    this.pdf = new SalesOrderPdfService(repo);
    this.download = new SalesOrderDownloadService(repo);
    this.mail = new SalesOrderMailService(repo, this.pdf);
    this.shipment = new SalesOrderShipmentService(repo);
    this.bulkShipment = new SalesOrderBulkShipmentService(repo);
  }

  searchOrders(c: AppContext, query: SearchOrdersQuery, sort?: SortQuery) {
    return this.query.searchOrders(c, query, sort);
  }

  searchOrdersPage(
    c: AppContext,
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchOrdersPage(c, query, params, sort);
  }

  getBackorderedItems(c: AppContext) {
    return this.query.getBackorderedItems(c);
  }

  getOrderDetail(c: AppContext, id: string) {
    return this.query.getOrderDetail(c, id);
  }

  createOrder(c: AppContext, formData: FormData, body: SalesOrderPayload) {
    return this.crud.createOrder(c, formData, body);
  }

  updateOrder(c: AppContext, id: string, formData: FormData, body: SalesOrderPayload) {
    return this.crud.updateOrder(c, id, formData, body);
  }

  deleteOrder(c: AppContext, id: string) {
    return this.deletion.deleteOrder(c, id);
  }

  performOrderDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performOrderDeletion(c, id, knownSnapshot);
  }

  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestOrderDeletion(c: AppContext, id: string) {
    return this.deletion.requestOrderDeletion(c, id);
  }

  retryBackorder(c: AppContext, id: string) {
    return this.stock.retryBackorder(c, id);
  }

  submitUpdateForApproval(
    c: AppContext,
    id: string,
    body: {
      header: Record<string, any>;
      items: any[];
      comment?: string;
      applicantDepartmentSurrogateId?: string | null;
    },
  ) {
    return this.approval.submitUpdateForApproval(c, id, body);
  }

  // Item7残課題2-5(#2): 品目の倉庫別在庫参照(FIFO自動割当の提案・受注フォームでの参照表示の両方に使う)
  getWarehouseStock(c: AppContext, itemId: string) {
    const repo = new WarehouseStockReservationRepository(c.env.DB);
    return repo.getAvailableByWarehouse(itemId);
  }

  // Item7残課題2-5(#4): 在庫一覧画面から、品目の引当元受注をトレースする
  getOrderReservationsForItem(itemId: string) {
    return this.stock.getOrderReservationsForItem(itemId);
  }

  // BUG-059: 見積明細ごとの受注済み数量・残数量(見積から受注を作成する画面用)
  getQuoteOrderProgress(quoteId: string) {
    return this.query.getQuoteOrderProgress(quoteId);
  }

  // Item7残課題6: 受注明細ごとの出荷済/残数量・倉庫別引当内訳(出荷指示/出庫の作成導線用)
  getShipmentProgress(c: AppContext, orderId: string) {
    return this.shipment.getShipmentProgress(orderId, c.env.DB);
  }

  // --- 受注一覧からの一括出荷指示/出庫作成 (sales-order-bulk-shipment.service.ts) ---
  computeBulkShipmentPlan(c: AppContext, orderIds: string[]) {
    return this.bulkShipment.computeBulkShipmentPlan(c, orderIds);
  }

  executeBulkShipmentPlan(c: AppContext, orderIds: string[]) {
    return this.bulkShipment.executeBulkShipmentPlan(c, orderIds);
  }

  // --- CSV入出力 (sales-order-csv.service.ts) ---
  exportCsv(c: AppContext) {
    return this.csv.exportCsv(c);
  }

  bulkImportCsv(c: AppContext, file: File) {
    return this.csv.bulkImportCsv(c, file);
  }

  // --- PDF生成 (sales-order-pdf.service.ts) ---

  // PERF-07 B-3・B-4
  buildPdfSource(...args: Parameters<SalesOrderPdfService["buildPdfSource"]>) {
    return this.pdf.buildPdfSource(...args);
  }

  storePdf(...args: Parameters<SalesOrderPdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- ダウンロード/OTP (sales-order-download.service.ts) ---
  getDownloadStream(id: string, attachmentId: string) {
    return this.download.getDownloadStream(id, attachmentId);
  }

  requestDownloadOtp(c: AppContext, orderId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(c, orderId, attachmentId, email);
  }

  verifyDownloadOtp(c: AppContext, orderId: string, attachmentId: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(c, orderId, attachmentId, email, otp);
  }

  // --- メール送信 (sales-order-mail.service.ts) ---
  bulkSendEmail(c: AppContext, payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(c, payload);
  }

  singleSendEmail(c: AppContext, id: string, payload: { recipientEmail: string; fallbackOperatorId?: string }) {
    return this.mail.singleSendEmail(c, id, payload);
  }
}
