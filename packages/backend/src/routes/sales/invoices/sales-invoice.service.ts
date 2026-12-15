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
    this.query = new SalesInvoiceQueryService(repo, scope);
    this.deletion = new SalesInvoiceDeleteService(repo, scope);
    this.approval = new SalesInvoiceApprovalService(repo, scope);
    this.csv = new SalesInvoiceCsvService(repo, scope);
    this.pdf = new SalesInvoicePdfService(repo, scope);
    this.download = new SalesInvoiceDownloadService(repo, scope);
    this.mail = new SalesInvoiceMailService(repo, this.pdf, scope);
  }

  // --- 検索/CRUD ---
  searchInvoices(query: SearchSalesInvoicesQuery, sort?: SortQuery) {
    return this.query.searchInvoices(query, sort);
  }

  searchInvoicesAll(query: SearchSalesInvoicesQuery) {
    return this.query.searchInvoicesAll(query);
  }

  searchInvoicesPage(
    query: SearchSalesInvoicesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchInvoicesPage(query, params, sort);
  }

  getInvoiceDetail(id: string) {
    return this.query.getInvoiceDetail(id);
  }

  getOrderInvoiceProgress(salesOrderId: string) {
    return this.query.getOrderInvoiceProgress(salesOrderId);
  }

  createInvoice(formData: FormData, body: SalesInvoicePayload) {
    return this.crud.createInvoice(formData, body);
  }

  updateInvoice(id: string, formData: FormData, body: SalesInvoicePayload) {
    return this.crud.updateInvoice(id, formData, body);
  }

  deleteInvoice(id: string) {
    return this.deletion.deleteInvoice(id);
  }

  performInvoiceDeletion(id: string, knownSnapshot?: Awaited<ReturnType<SalesInvoiceRepository["findInvoiceById"]>>) {
    return this.deletion.performInvoiceDeletion(id, knownSnapshot);
  }

  submitForApproval(id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.approval.submitForApproval(id, applicantDepartmentSurrogateId);
  }

  requestInvoiceDeletion(id: string) {
    return this.deletion.requestInvoiceDeletion(id);
  }

  // --- CSV入出力 ---
  // PERF-14: 一覧と同じ検索条件で絞る(条件が無ければ全件)
  exportCsv(query?: SearchSalesInvoicesQuery) {
    return this.csv.exportCsv(query);
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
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
  requestDownloadOtp(invoiceId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(invoiceId, attachmentId, email);
  }

  verifyDownloadOtp(
    invoiceId: string,
    attachmentId: string,
    email: string | undefined,
    otp: string,
  ) {
    return this.download.verifyDownloadOtp(invoiceId, attachmentId, email, otp);
  }

  // --- K-4-1: メール送信 ---
  bulkSendEmail(payload: BulkSendEmailInput) {
    return this.mail.bulkSendEmail(payload);
  }

  singleSendEmail(
    id: string,
    payload: { recipientEmail: string; fallbackOperatorId?: string },
  ) {
    return this.mail.singleSendEmail(id, payload);
  }
}
