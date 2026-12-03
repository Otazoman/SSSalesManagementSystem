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
import type { AppContext } from "../../../platform/http/app-context";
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
    this.crud = new BillingCrudService(repo);
    this.csv = new BillingCsvService(repo, scope);
    this.pdf = new BillingPdfService(repo);
    this.reconciliation = new BillingReconciliationService(repo, scope);
    this.mail = new BillingMailService(repo, this.pdf);
    this.download = new BillingDownloadService(repo);
  }

  // --- 検索/CRUD ---
  searchHeaders(c: AppContext, query: SearchBillingQuery, sort?: SortQuery) {
    return this.crud.searchHeaders(c, query, sort);
  }

  searchHeadersPage(c: AppContext, query: SearchBillingQuery, params: PaginationParams, sort?: SortQuery) {
    return this.crud.searchHeadersPage(c, query, params, sort);
  }

  getBillingDetail(c: AppContext, id: string) {
    return this.crud.getBillingDetail(c, id);
  }

  createBilling(c: AppContext, body: CreateBillingPayload) {
    return this.crud.createBilling(c, body);
  }

  // REQ-030 手順6
  createAdvanceBilling(c: AppContext, salesOrderId: string) {
    return this.crud.createAdvanceBilling(c, salesOrderId);
  }

  deleteBilling(c: AppContext, id: string) {
    return this.crud.deleteBilling(c, id);
  }

  // --- 消込 ---
  recordPaymentReceipt(c: AppContext, billingHeaderId: string, body: PaymentReceiptPayload) {
    return this.reconciliation.recordPaymentReceipt(c, billingHeaderId, body);
  }

  // REQ-030 手順2
  cancelPaymentReceipt(c: AppContext, billingHeaderId: string, receiptId: string) {
    return this.reconciliation.cancelPaymentReceipt(c, billingHeaderId, receiptId);
  }

  // --- CSV入出力 ---
  exportCsv(c: AppContext) {
    return this.csv.exportCsv(c);
  }

  bulkImportCsv(c: AppContext, file: File) {
    return this.csv.bulkImportCsv(c, file);
  }

  exportPaymentReceiptsCsv(c: AppContext) {
    return this.csv.exportPaymentReceiptsCsv(c);
  }

  bulkImportPaymentReceiptsCsv(c: AppContext, file: File) {
    return this.csv.bulkImportPaymentReceiptsCsv(c, file);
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
    c: AppContext,
    id: string,
    payload: { recipientEmail: string; fallbackOperatorId?: string },
  ) {
    return this.mail.singleSendEmail(c, id, payload);
  }

  // --- 追加要望: 一覧からの一括メール送信 ---
  sendBulkEmail(c: AppContext, payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(c, payload);
  }

  // --- 追加要望: OTPダウンロード(外部公開) ---
  requestDownloadOtp(c: AppContext, id: string, email: string | undefined) {
    return this.download.requestDownloadOtp(c, id, email);
  }

  verifyDownloadOtp(c: AppContext, id: string, email: string | undefined, otp: string) {
    return this.download.verifyDownloadOtp(c, id, email, otp);
  }
}
