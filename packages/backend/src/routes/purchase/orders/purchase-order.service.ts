import { PurchaseOrderRepository } from "./purchase-order.repository";
import {
  SearchOrdersQuery,
  PurchaseOrderPayload,
  BulkSendEmailInput,
  UpdateDeliveryDatesInput,
} from "./purchase-order.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { PurchaseOrderCrudService } from "./purchase-order-crud.service";
import { PurchaseOrderCsvService } from "./purchase-order-csv.service";
import { PurchaseOrderPdfService } from "./purchase-order-pdf.service";
import { PurchaseOrderDownloadService } from "./purchase-order-download.service";
import { PurchaseOrderMailService } from "./purchase-order-mail.service";
import { PurchaseOrderReceiptService } from "./purchase-order-receipt.service";
import { ReceiptsRepository } from "../../inventory/receipts/receipts.repository";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// quote.service.ts/purchase-requisition.service.tsと同じ方針。薄いファサードとして残し、
// index.ts・workflow-engine/target-adapters/purchase-orders.adapter.tsからの呼び出し方を
// 一切変更しないことで、両ファイル・既存テストへの影響を無くしている
export class PurchaseOrderService {
  private crud: PurchaseOrderCrudService;
  private csv: PurchaseOrderCsvService;
  private pdf: PurchaseOrderPdfService;
  private download: PurchaseOrderDownloadService;
  private mail: PurchaseOrderMailService;
  private receipt: PurchaseOrderReceiptService;
  private repo: PurchaseOrderRepository;

  constructor(repo: PurchaseOrderRepository, d1: D1Database, scope: RequestScope) {
    this.repo = repo;
    this.crud = new PurchaseOrderCrudService(repo, scope);
    this.csv = new PurchaseOrderCsvService(repo, scope);
    this.pdf = new PurchaseOrderPdfService(repo);
    this.download = new PurchaseOrderDownloadService(repo);
    this.mail = new PurchaseOrderMailService(repo, this.pdf);
    // Item9: 発注→入荷の消込連携(receipts側のReceiptsRepositoryと合成)
    this.receipt = new PurchaseOrderReceiptService(repo, new ReceiptsRepository(d1));
  }

  // --- 検索/CRUD ---
  searchOrders(c: AppContext, query: SearchOrdersQuery, sort?: SortQuery) {
    return this.crud.searchOrders(c, query, sort);
  }

  searchOrdersPage(
    c: AppContext,
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.crud.searchOrdersPage(c, query, params, sort);
  }

  getOrderDetail(c: AppContext, id: string) {
    return this.crud.getOrderDetail(c, id);
  }

  createOrder(c: AppContext, formData: FormData, body: PurchaseOrderPayload) {
    return this.crud.createOrder(c, formData, body);
  }

  updateOrder(c: AppContext, id: string, formData: FormData, body: PurchaseOrderPayload) {
    return this.crud.updateOrder(c, id, formData, body);
  }

  updateDeliveryDates(c: AppContext, id: string, body: UpdateDeliveryDatesInput) {
    return this.crud.updateDeliveryDates(c, id, body);
  }

  deleteOrder(c: AppContext, id: string) {
    return this.crud.deleteOrder(c, id);
  }

  performOrderDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.crud.performOrderDeletion(c, id, knownSnapshot);
  }

  submitForApproval(c: AppContext, id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.crud.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestOrderDeletion(c: AppContext, id: string) {
    return this.crud.requestOrderDeletion(c, id);
  }

  // --- CSV入出力 ---
  exportCsv(c: AppContext) {
    return this.csv.exportCsv(c);
  }

  bulkImportCsv(c: AppContext, file: File) {
    return this.csv.bulkImportCsv(c, file);
  }

  // --- PDF生成 ---

  // PERF-07 B-3・B-4
  buildPdfSource(...args: Parameters<PurchaseOrderPdfService["buildPdfSource"]>) {
    return this.pdf.buildPdfSource(...args);
  }

  storePdf(...args: Parameters<PurchaseOrderPdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- ダウンロード/OTP ---
  getDownloadStream(id: string, attachmentId: string) {
    return this.download.getDownloadStream(id, attachmentId);
  }

  requestDownloadOtp(c: AppContext, orderId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(c, orderId, attachmentId, email);
  }

  verifyDownloadOtp(c: AppContext, orderId: string, attachmentId: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(c, orderId, attachmentId, email, otp);
  }

  // --- メール送信 ---
  bulkSendEmail(c: AppContext, payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(c, payload);
  }

  singleSendEmail(
    c: AppContext,
    id: string,
    payload: { recipientEmail: string; fallbackOperatorId?: string },
  ) {
    return this.mail.singleSendEmail(c, id, payload);
  }

  // --- 発注→入荷の消込連携 ---
  getReceiptProgress(orderId: string) {
    return this.receipt.getReceiptProgress(orderId);
  }
}
