import { BillingRepository } from "./billing.repository";
import {
  SearchBillingQuery,
  CreateBillingPayload,
  PaymentReceiptPayload,
  BulkSendEmailInput,
} from "./billing.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { BillingCrudService } from "./billing-crud.service";
import { BillingCsvService } from "./billing-csv.service";
import { BillingPdfService } from "./billing-pdf.service";
import { BillingReconciliationService } from "./billing-reconciliation.service";
import { BillingMailService } from "./billing-mail.service";
import { BillingDownloadService } from "./billing-download.service";
import { SortQuery } from "../../../platform/http/sort";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item8 Phase4: quote.service.ts等と同じファサード構成。K-4-4でメール送信サブサービスを追加。
// 追加要望: OTPダウンロードサブサービスを追加
export class BillingService {
  private crud: BillingCrudService;
  private csv: BillingCsvService;
  private pdf: BillingPdfService;
  private reconciliation: BillingReconciliationService;
  private mail: BillingMailService;
  private download: BillingDownloadService;

  constructor(repo: BillingRepository, scope: RequestScope) {
    this.crud = new BillingCrudService(repo, scope);
    this.csv = new BillingCsvService(repo, scope);
    this.pdf = new BillingPdfService(repo, scope);
    this.reconciliation = new BillingReconciliationService(repo, scope);
    this.mail = new BillingMailService(repo, this.pdf, scope);
    this.download = new BillingDownloadService(repo, scope);
  }

  // --- 検索/CRUD ---
  searchHeaders(query: SearchBillingQuery, sort?: SortQuery) {
    return this.crud.searchHeaders(query, sort);
  }

  searchHeadersAll(query: SearchBillingQuery) {
    return this.crud.searchHeadersAll(query);
  }

  searchHeadersPage(query: SearchBillingQuery, params: PaginationParams, sort?: SortQuery) {
    return this.crud.searchHeadersPage(query, params, sort);
  }

  getBillingDetail(id: string) {
    return this.crud.getBillingDetail(id);
  }

  createBilling(body: CreateBillingPayload) {
    return this.crud.createBilling(body);
  }

  // REQ-030 手順6
  createAdvanceBilling(salesOrderId: string) {
    return this.crud.createAdvanceBilling(salesOrderId);
  }

  deleteBilling(id: string) {
    return this.crud.deleteBilling(id);
  }

  // --- 消込 ---
  recordPaymentReceipt(billingHeaderId: string, body: PaymentReceiptPayload) {
    return this.reconciliation.recordPaymentReceipt(billingHeaderId, body);
  }

  // REQ-030 手順2
  cancelPaymentReceipt(billingHeaderId: string, receiptId: string) {
    return this.reconciliation.cancelPaymentReceipt(billingHeaderId, receiptId);
  }

  // --- CSV入出力 ---
  // PERF-14: 一覧と同じ検索条件で絞る(条件が無ければ全件)
  exportCsv(query?: SearchBillingQuery) {
    return this.csv.exportCsv(query);
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
  }

  exportPaymentReceiptsCsv() {
    return this.csv.exportPaymentReceiptsCsv();
  }

  bulkImportPaymentReceiptsCsv(file: File) {
    return this.csv.bulkImportPaymentReceiptsCsv(file);
  }

  // --- PDF発行 ---

  // PERF-07 B-3・B-4
  buildPdfSource(...args: Parameters<BillingPdfService["buildPdfSource"]>) {
    return this.pdf.buildPdfSource(...args);
  }

  storePdf(...args: Parameters<BillingPdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- K-4-4: 再発行(保存済みPDFの再ダウンロード・再送付) ---
  getDownloadStream(id: string) {
    return this.pdf.getDownloadStream(id);
  }

  sendEmail(
    id: string,
    payload: { recipientEmail: string; fallbackOperatorId?: string },
  ) {
    return this.mail.singleSendEmail(id, payload);
  }

  // --- 追加要望: 一覧からの一括メール送信 ---
  sendBulkEmail(payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(payload);
  }

  // --- 追加要望: OTPダウンロード(外部公開) ---
  requestDownloadOtp(id: string, email: string | undefined) {
    return this.download.requestDownloadOtp(id, email);
  }

  verifyDownloadOtp(id: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(id, email, otp);
  }
}
