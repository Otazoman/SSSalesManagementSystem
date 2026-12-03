import { SalesInvoiceRepository } from "./sales-invoice.repository";
import { SearchSalesInvoicesQuery, SalesInvoicePayload, BulkSendEmailInput } from "./sales-invoice.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SalesInvoiceCrudService } from "./sales-invoice-crud.service";
import { SalesInvoiceQueryService } from "./sales-invoice-query.service";
import { SalesInvoiceDeleteService } from "./sales-invoice-delete.service";
import { SalesInvoiceApprovalService } from "./sales-invoice-approval.service";
import { SalesInvoiceCsvService } from "./sales-invoice-csv.service";
import { SalesInvoicePdfService } from "./sales-invoice-pdf.service";
import { SalesInvoiceDownloadService } from "./sales-invoice-download.service";
import { SalesInvoiceMailService } from "./sales-invoice-mail.service";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item8: quote.service.tsと同じファサード構成。K-4-1でmail/OTPダウンロードのサブサービスを追加
// (Phase2時点では承認済み実装計画により対象外としていたが、K-4-1で見積・発注と揃える方針に変更)
export class SalesInvoiceService {
  private crud: SalesInvoiceCrudService;
  private query: SalesInvoiceQueryService;
  private deletion: SalesInvoiceDeleteService;
  private approval: SalesInvoiceApprovalService;
  private csv: SalesInvoiceCsvService;
  private pdf: SalesInvoicePdfService;
  private download: SalesInvoiceDownloadService;
  private mail: SalesInvoiceMailService;

  constructor(repo: SalesInvoiceRepository, scope: RequestScope) {
    this.crud = new SalesInvoiceCrudService(repo, scope);
    this.query = new SalesInvoiceQueryService(repo);
    this.deletion = new SalesInvoiceDeleteService(repo, scope);
    this.approval = new SalesInvoiceApprovalService(repo, scope);
    this.csv = new SalesInvoiceCsvService(repo, scope);
    this.pdf = new SalesInvoicePdfService(repo);
    this.download = new SalesInvoiceDownloadService(repo);
    this.mail = new SalesInvoiceMailService(repo, this.pdf);
  }

  // --- 検索/CRUD ---
  searchInvoices(c: AppContext, query: SearchSalesInvoicesQuery, sort?: SortQuery) {
    return this.query.searchInvoices(c, query, sort);
  }

  searchInvoicesPage(
    c: AppContext,
    query: SearchSalesInvoicesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchInvoicesPage(c, query, params, sort);
  }

  getInvoiceDetail(c: AppContext, id: string) {
    return this.query.getInvoiceDetail(c, id);
  }

  getOrderInvoiceProgress(c: AppContext, salesOrderId: string) {
    return this.query.getOrderInvoiceProgress(c, salesOrderId);
  }

  createInvoice(c: AppContext, formData: FormData, body: SalesInvoicePayload) {
    return this.crud.createInvoice(c, formData, body);
  }

  updateInvoice(c: AppContext, id: string, formData: FormData, body: SalesInvoicePayload) {
    return this.crud.updateInvoice(c, id, formData, body);
  }

  deleteInvoice(c: AppContext, id: string) {
    return this.deletion.deleteInvoice(c, id);
  }

  performInvoiceDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performInvoiceDeletion(c, id, knownSnapshot);
  }

  submitForApproval(c: AppContext, id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestInvoiceDeletion(c: AppContext, id: string) {
    return this.deletion.requestInvoiceDeletion(c, id);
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
  buildPdfSource(...args: Parameters<SalesInvoicePdfService["buildPdfSource"]>) {
    return this.pdf.buildPdfSource(...args);
  }

  storePdf(...args: Parameters<SalesInvoicePdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- 添付ファイルダウンロード(認証済みルート) ---
  getDownloadStream(id: string, attachmentId: string) {
    return this.download.getDownloadStream(id, attachmentId);
  }

  // --- K-4-1: OTPダウンロード(外部公開ルート) ---
  requestDownloadOtp(c: AppContext, invoiceId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(c, invoiceId, attachmentId, email);
  }

  verifyDownloadOtp(
    c: AppContext,
    invoiceId: string,
    attachmentId: string,
    email: string | undefined,
    otp: string,
  ) {
    return this.download.verifyDownloadOtp(c, invoiceId, attachmentId, email, otp);
  }

  // --- K-4-1: メール送信 ---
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
}
