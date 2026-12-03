import { QuoteRepository } from "./quote.repository";
import { SearchQuotesQuery, QuotePayload, BulkSendEmailInput } from "./quote.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { QuoteCrudService } from "./quote-crud.service";
import { QuoteQueryService } from "./quote-query.service";
import { QuoteDeleteService } from "./quote-delete.service";
import { QuoteApprovalService } from "./quote-approval.service";
import { QuoteCsvService } from "./quote-csv.service";
import { QuotePdfService } from "./quote-pdf.service";
import { QuoteDownloadService } from "./quote-download.service";
import { QuoteMailService } from "./quote-mail.service";
import { SortQuery } from "../../../platform/http/sort";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { AppContext } from "../../../platform/http/app-context";

// Item4-f: 元々このファイル1つ(1454行)に検索/CRUD・CSV入出力・PDF生成・OTPダウンロード・
// メール送信という5つの関心事が同居していたため、用途別のサブサービスへ分割した。
// このクラス自体は薄いファサードとして残し、routes/sales/quotes/index.ts と
// workflow-engine/target-adapters/quotes.adapter.ts からの呼び出し方(publicメソッドのシグネチャ)を
// 一切変更しないことで、両ファイル・既存テストへの影響を無くしている。
export class QuoteService {
  private crud: QuoteCrudService;
  private query: QuoteQueryService;
  private deletion: QuoteDeleteService;
  private approval: QuoteApprovalService;
  private csv: QuoteCsvService;
  private pdf: QuotePdfService;
  private download: QuoteDownloadService;
  private mail: QuoteMailService;

  // scope は書き込みを記録する db(scope.db)を使うサブサービスにだけ渡す(crud・deletion・approval・csv)
  constructor(repo: QuoteRepository, scope: RequestScope) {
    this.crud = new QuoteCrudService(repo, scope);
    this.query = new QuoteQueryService(repo);
    this.deletion = new QuoteDeleteService(repo, scope);
    this.approval = new QuoteApprovalService(repo, scope);
    this.csv = new QuoteCsvService(repo, scope);
    this.pdf = new QuotePdfService(repo);
    this.download = new QuoteDownloadService(repo);
    this.mail = new QuoteMailService(repo, this.pdf);
  }

  // --- 検索/CRUD (quote-crud.service.ts) ---
  searchQuotes(c: AppContext, query: SearchQuotesQuery, sort?: SortQuery) {
    return this.query.searchQuotes(c, query, sort);
  }

  searchQuotesPage(
    c: AppContext,
    query: SearchQuotesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchQuotesPage(c, query, params, sort);
  }

  getQuoteDetail(c: AppContext, id: string) {
    return this.query.getQuoteDetail(c, id);
  }

  createQuote(c: AppContext, formData: FormData, body: QuotePayload) {
    return this.crud.createQuote(c, formData, body);
  }

  updateQuote(c: AppContext, id: string, formData: FormData, body: QuotePayload) {
    return this.crud.updateQuote(c, id, formData, body);
  }

  deleteQuote(c: AppContext, id: string) {
    return this.deletion.deleteQuote(c, id);
  }

  performQuoteDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performQuoteDeletion(c, id, knownSnapshot);
  }

  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestQuoteDeletion(c: AppContext, id: string) {
    return this.deletion.requestQuoteDeletion(c, id);
  }

  // --- CSV入出力 (quote-csv.service.ts) ---
  exportCsv(c: AppContext) {
    return this.csv.exportCsv(c);
  }

  bulkImportCsv(c: AppContext, file: File) {
    return this.csv.bulkImportCsv(c, file);
  }

  // --- PDF生成 (quote-pdf.service.ts) ---

  // PERF-07 B-3・B-4
  buildPdfSource(c: AppContext, id: string, options: { includeOrderForm?: boolean; withLayout?: boolean } = {}) {
    return this.pdf.buildPdfSource(c, id, options);
  }

  storePdf(...args: Parameters<QuotePdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- ダウンロード/OTP (quote-download.service.ts) ---
  getDownloadStream(id: string, attachmentId: string) {
    return this.download.getDownloadStream(id, attachmentId);
  }

  requestDownloadOtp(c: AppContext, quoteId: string, attachmentId: string, email: string | undefined) {
    return this.download.requestDownloadOtp(c, quoteId, attachmentId, email);
  }

  verifyDownloadOtp(
    c: AppContext,
    quoteId: string,
    attachmentId: string,
    email: string | undefined,
    otp: string,
  ) {
    return this.download.verifyDownloadOtp(c, quoteId, attachmentId, email, otp);
  }

  // --- メール送信 (quote-mail.service.ts) ---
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
