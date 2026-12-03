import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import {
  SearchPurchaseRecognitionsQuery,
  PurchaseRecognitionPayload,
} from "./purchase-recognition.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { PurchaseRecognitionCrudService } from "./purchase-recognition-crud.service";
import { PurchaseRecognitionCsvService } from "./purchase-recognition-csv.service";
import { PurchaseRecognitionPdfService } from "./purchase-recognition-pdf.service";
import { NotFoundError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item10: sales-invoice.service.tsと同じファサード構成。mail/OTPダウンロード機能は
// 承認済み実装計画により対象外のため、その2機能に相当するサブサービスは持たない
export class PurchaseRecognitionService {
  private crud: PurchaseRecognitionCrudService;
  private csv: PurchaseRecognitionCsvService;
  private pdf: PurchaseRecognitionPdfService;
  private repo: PurchaseRecognitionRepository;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.crud = new PurchaseRecognitionCrudService(repo, scope);
    this.csv = new PurchaseRecognitionCsvService(repo, scope);
    this.pdf = new PurchaseRecognitionPdfService(repo);
  }

  // --- 検索/CRUD ---
  searchRecognitions(c: AppContext, query: SearchPurchaseRecognitionsQuery, sort?: SortQuery) {
    return this.crud.searchRecognitions(c, query, sort);
  }

  searchRecognitionsPage(
    c: AppContext,
    query: SearchPurchaseRecognitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.crud.searchRecognitionsPage(c, query, params, sort);
  }

  getRecognitionDetail(c: AppContext, id: string) {
    return this.crud.getRecognitionDetail(c, id);
  }

  getOrderRecognitionProgress(c: AppContext, orderId: string) {
    return this.crud.getOrderRecognitionProgress(c, orderId);
  }

  createRecognition(c: AppContext, formData: FormData, body: PurchaseRecognitionPayload) {
    return this.crud.createRecognition(c, formData, body);
  }

  updateRecognition(c: AppContext, id: string, formData: FormData, body: PurchaseRecognitionPayload) {
    return this.crud.updateRecognition(c, id, formData, body);
  }

  deleteRecognition(c: AppContext, id: string) {
    return this.crud.deleteRecognition(c, id);
  }

  performRecognitionDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.crud.performRecognitionDeletion(c, id, knownSnapshot);
  }

  submitForApproval(c: AppContext, id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.crud.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestRecognitionDeletion(c: AppContext, id: string) {
    return this.crud.requestRecognitionDeletion(c, id);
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
  buildPdfSource(...args: Parameters<PurchaseRecognitionPdfService["buildPdfSource"]>) {
    return this.pdf.buildPdfSource(...args);
  }

  storePdf(...args: Parameters<PurchaseRecognitionPdfService["storePdf"]>) {
    return this.pdf.storePdf(...args);
  }

  // --- 添付ファイルダウンロード(認証済みルートのみ。OTP公開ダウンロードは対象外) ---
  async getDownloadStream(id: string, attachmentId: string) {
    const attachment = await this.repo.findAttachmentByIdAndRecognitionId(attachmentId, id);
    if (!attachment || !attachment.attachmentR2Path) {
      throw new NotFoundError("指定されたファイルレコードが見つかりません");
    }
    return { attachment };
  }
}
