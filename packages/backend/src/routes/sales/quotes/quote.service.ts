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
import { markQuoteLost as markLost, cancelQuoteLost as cancelLost } from "./quote-lost.service";
import { SortQuery } from "../../../platform/http/sort";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { AppContext } from "../../../platform/http/app-context";

// Item4-f: 元々このファイル1つ(1454行)に検索/CRUD・CSV入出力・PDF生成・OTPダウンロード・
// メール送信という5つの関心事が同居していたため、用途別のサブサービスへ分割した。
// このクラス自体は薄いファサードとして残し、routes/sales/quotes/index.ts と
// workflow-engine/target-adapters/quotes.adapter.ts からの呼び出し方(publicメソッドのシグネチャ)を
// 一切変更しないことで、両ファイル・既存テストへの影響を無くしている。
// TSK-019 段階D: service は c を受け取らず、リクエストの値は scope(RequestScope)からだけ読む。
// c が要るメソッドは、c でしか取れない値(リクエストの URL・セッション・ワークフローの文脈・
// 既存の共通関数が AppContext を要求するもの)を使うため、c をそのまま受け取る。
export class QuoteService {
  private scope: RequestScope;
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
    this.scope = scope;
    this.crud = new QuoteCrudService(repo, scope);
    this.query = new QuoteQueryService(repo, scope);
    this.deletion = new QuoteDeleteService(repo, scope);
    this.approval = new QuoteApprovalService(repo, scope);
    this.csv = new QuoteCsvService(repo, scope);
    this.pdf = new QuotePdfService(repo, scope);
    this.download = new QuoteDownloadService(repo);
    this.mail = new QuoteMailService(repo, this.pdf, scope);
  }

  // --- 検索/CRUD (quote-crud.service.ts) ---
  searchQuotes(query: SearchQuotesQuery, sort?: SortQuery) {
    return this.query.searchQuotes(query, sort);
  }

  searchQuotesPage(
    query: SearchQuotesQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchQuotesPage(query, params, sort);
  }

  // c: 詳細の添付 URL にリクエストの URL(origin)を使う
  getQuoteDetail(c: AppContext, id: string) {
    return this.query.getQuoteDetail(c, id);
  }

  // c: 伝票番号の書式の取得(getDocumentNumberFormatConfig が AppContext を受け取る)
  createQuote(c: AppContext, formData: FormData, body: QuotePayload) {
    return this.crud.createQuote(c, formData, body);
  }

  updateQuote(id: string, formData: FormData, body: QuotePayload) {
    return this.crud.updateQuote(id, formData, body);
  }

  deleteQuote(id: string) {
    return this.deletion.deleteQuote(id);
  }

  performQuoteDeletion(id: string, knownSnapshot?: any) {
    return this.deletion.performQuoteDeletion(id, knownSnapshot);
  }

  // c: ワークフローの開始・通知(WorkflowEngine / notifyApprovalRequestSubmitted)とセッションの取得が AppContext を要求する
  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  // c: 同上(ワークフローの開始・通知・セッション)
  requestQuoteDeletion(c: AppContext, id: string) {
    return this.deletion.requestQuoteDeletion(c, id);
  }

  // --- 失注・取消 (quote-lost.service.ts) ---
  markQuoteLost(id: string, input: { lostDate: string; lostReason?: string | null }) {
    return markLost(this.scope, id, input);
  }

  cancelQuoteLost(id: string) {
    return cancelLost(this.scope, id);
  }

  // --- CSV入出力 (quote-csv.service.ts) ---
  exportCsv() {
    return this.csv.exportCsv();
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
  }

  // --- PDF生成 (quote-pdf.service.ts) ---

  // PERF-07 B-3・B-4
  buildPdfSource(id: string, options: { includeOrderForm?: boolean; withLayout?: boolean } = {}) {
    return this.pdf.buildPdfSource(id, options);
  }

  storePdf(...args: Parameters<QuotePdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- ダウンロード/OTP (quote-download.service.ts) ---
  getDownloadStream(id: string, attachmentId: string) {
    return this.download.getDownloadStream(id, attachmentId);
  }

  // c: OTP の送信・照合(sendDocumentOtpToRecipients / verifyDocumentOtp)が AppContext を要求する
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
