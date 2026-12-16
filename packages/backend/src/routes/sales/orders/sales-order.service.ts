import { SalesOrderRepository } from "./sales-order.repository";
import { SearchOrdersQuery, SalesOrderPayload, BulkSendEmailInput } from "./sales-order.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SalesOrderCrudService } from "./sales-order-crud.service";
import { SalesOrderQueryService } from "./sales-order-query.service";
import { SalesOrderDeleteService } from "./sales-order-delete.service";
import { SalesOrderApprovalService } from "./sales-order-approval.service";
import type { SalesOrderUpdateHeader, SalesOrderUpdateItem } from "./sales-order-approval.service";
import { SalesOrderStockService } from "./sales-order-stock.service";
import { SalesOrderCsvService } from "./sales-order-csv.service";
import { SalesOrderPdfService } from "./sales-order-pdf.service";
import { SalesOrderDownloadService } from "./sales-order-download.service";
import { SalesOrderMailService } from "./sales-order-mail.service";
import { SalesOrderShipmentService } from "./sales-order-shipment.service";
import { SalesOrderBulkShipmentService } from "./sales-order-bulk-shipment.service";
import { WarehouseStockReservationRepository } from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { SortQuery } from "../../../platform/http/sort";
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
  private scope: RequestScope;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.scope = scope;
    this.crud = new SalesOrderCrudService(repo, scope);
    this.query = new SalesOrderQueryService(repo, scope);
    this.deletion = new SalesOrderDeleteService(repo, scope);
    this.approval = new SalesOrderApprovalService(repo, scope);
    this.stock = new SalesOrderStockService(repo, scope);
    this.csv = new SalesOrderCsvService(repo, scope);
    this.pdf = new SalesOrderPdfService(repo, scope);
    this.download = new SalesOrderDownloadService(repo, scope);
    this.mail = new SalesOrderMailService(repo, this.pdf, scope);
    this.shipment = new SalesOrderShipmentService(repo);
    this.bulkShipment = new SalesOrderBulkShipmentService(repo, scope);
  }

  searchOrders(query: SearchOrdersQuery, sort?: SortQuery) {
    return this.query.searchOrders(query, sort);
  }

  searchOrdersAll(query: SearchOrdersQuery) {
    return this.query.searchOrdersAll(query);
  }

  searchOrdersPage(
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchOrdersPage(query, params, sort);
  }

  getBackorderedItems() {
    return this.query.getBackorderedItems();
  }

  getOrderDetail(id: string) {
    return this.query.getOrderDetail(id);
  }

  createOrder(formData: FormData, body: SalesOrderPayload) {
    return this.crud.createOrder(formData, body);
  }

  updateOrder(id: string, formData: FormData, body: SalesOrderPayload) {
    return this.crud.updateOrder(id, formData, body);
  }

  deleteOrder(id: string) {
    return this.deletion.deleteOrder(id);
  }

  performOrderDeletion(id: string, knownSnapshot?: Awaited<ReturnType<SalesOrderRepository["findOrderById"]>>) {
    return this.deletion.performOrderDeletion(id, knownSnapshot);
  }

  submitForApproval(
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(id, applicantDepartmentSurrogateId);
  }

  requestOrderDeletion(id: string) {
    return this.deletion.requestOrderDeletion(id);
  }

  retryBackorder(id: string) {
    return this.stock.retryBackorder(id);
  }

  submitUpdateForApproval(
    id: string,
    body: {
      header: SalesOrderUpdateHeader;
      items: SalesOrderUpdateItem[];
      comment?: string;
      applicantDepartmentSurrogateId?: string | null;
    },
  ) {
    return this.approval.submitUpdateForApproval(id, body);
  }

  // Item7残課題2-5(#2): 品目の倉庫別在庫参照(FIFO自動割当の提案・受注フォームでの参照表示の両方に使う)
  getWarehouseStock(itemId: string) {
    const repo = new WarehouseStockReservationRepository(this.scope.env.DB);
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
  getShipmentProgress(orderId: string) {
    return this.shipment.getShipmentProgress(orderId, this.scope.env.DB);
  }

  // --- 受注一覧からの一括出荷指示/出庫作成 (sales-order-bulk-shipment.service.ts) ---
  computeBulkShipmentPlan(orderIds: string[]) {
    return this.bulkShipment.computeBulkShipmentPlan(orderIds);
  }

  executeBulkShipmentPlan(orderIds: string[]) {
    return this.bulkShipment.executeBulkShipmentPlan(orderIds);
  }

  // --- CSV入出力 (sales-order-csv.service.ts) ---
  // PERF-14: 一覧と同じ検索条件で絞る(条件が無ければ全件)
  exportCsv(query?: SearchOrdersQuery) {
    return this.csv.exportCsv(query);
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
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

  requestDownloadOtp(orderId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(orderId, attachmentId, email);
  }

  verifyDownloadOtp(orderId: string, attachmentId: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(orderId, attachmentId, email, otp);
  }

  // --- メール送信 (sales-order-mail.service.ts) ---
  bulkSendEmail(payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(payload);
  }

  singleSendEmail(id: string, payload: { recipientEmail: string; fallbackOperatorId?: string }) {
    return this.mail.singleSendEmail(id, payload);
  }
}
