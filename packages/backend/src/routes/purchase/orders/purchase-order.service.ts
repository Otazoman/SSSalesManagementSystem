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
    this.pdf = new PurchaseOrderPdfService(repo, scope);
    this.download = new PurchaseOrderDownloadService(repo, scope);
    this.mail = new PurchaseOrderMailService(repo, this.pdf, scope);
    // Item9: 発注→入荷の消込連携(receipts側のReceiptsRepositoryと合成)
    this.receipt = new PurchaseOrderReceiptService(repo, new ReceiptsRepository(d1));
  }

  // --- 検索/CRUD ---
  searchOrders(query: SearchOrdersQuery, sort?: SortQuery) {
    return this.crud.searchOrders(query, sort);
  }

  searchOrdersPage(query: SearchOrdersQuery, params: PaginationParams, sort?: SortQuery) {
    return this.crud.searchOrdersPage(query, params, sort);
  }

  searchOrdersAll(query: SearchOrdersQuery) {
    return this.crud.searchOrdersAll(query);
  }

  getOrderDetail(id: string) {
    return this.crud.getOrderDetail(id);
  }

  createOrder(formData: FormData, body: PurchaseOrderPayload) {
    return this.crud.createOrder(formData, body);
  }

  updateOrder(id: string, formData: FormData, body: PurchaseOrderPayload) {
    return this.crud.updateOrder(id, formData, body);
  }

  updateDeliveryDates(id: string, body: UpdateDeliveryDatesInput) {
    return this.crud.updateDeliveryDates(id, body);
  }

  deleteOrder(id: string) {
    return this.crud.deleteOrder(id);
  }

  performOrderDeletion(id: string, knownSnapshot?: Awaited<ReturnType<PurchaseOrderRepository["findOrderById"]>>) {
    return this.crud.performOrderDeletion(id, knownSnapshot);
  }

  submitForApproval(id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.crud.submitForApproval(id, applicantDepartmentSurrogateId);
  }

  requestOrderDeletion(id: string) {
    return this.crud.requestOrderDeletion(id);
  }

  // --- CSV入出力 ---
  // PERF-14: 一覧と同じ検索条件で絞る(条件が無ければ全件)
  exportCsv(query?: SearchOrdersQuery) {
    return this.csv.exportCsv(query);
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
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

  requestDownloadOtp(orderId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(orderId, attachmentId, email);
  }

  verifyDownloadOtp(orderId: string, attachmentId: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(orderId, attachmentId, email, otp);
  }

  // --- メール送信 ---
  bulkSendEmail(payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(payload);
  }

  singleSendEmail(
    id: string,
    payload: { recipientEmail: string; fallbackOperatorId?: string },
  ) {
    return this.mail.singleSendEmail(id, payload);
  }

  // --- 発注→入荷の消込連携 ---
  getReceiptProgress(orderId: string) {
    return this.receipt.getReceiptProgress(orderId);
  }
}
