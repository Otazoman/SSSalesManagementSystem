import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { PurchaseRecognitionPayload } from "./purchase-recognition.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SearchPurchaseRecognitionsQuery } from "./purchase-recognition.schema";
import { SortQuery } from "../../../platform/http/sort";
import { DEFAULT_TAX_ROUNDING_MODE, type TaxRoundingMode } from "report-renderer/compute-tax-amounts";
import type { AppContext } from "../../../platform/http/app-context";
import { PurchaseRecognitionQueryService } from "./purchase-recognition-query.service";
import { PurchaseRecognitionSaveService } from "./purchase-recognition-save.service";
import { PurchaseRecognitionDeleteService } from "./purchase-recognition-delete.service";
import { PurchaseRecognitionApprovalService } from "./purchase-recognition-approval.service";
import { PurchaseRecognitionJournalService } from "./purchase-recognition-journal.service";
import type { RequestScope } from "../../../platform/http/request-scope";

const NON_PURCHASE_DOCUMENT_TYPES = ["RETURN", "DISCOUNT", "CORRECTION"];

// Item10: sales-invoice-crud.service.tsと完全に対称な構成。仕入(purchase_recognitions)の
// 検索・詳細取得・CRUD・承認申請/削除申請の状態遷移、および確定(APPROVED)時の
// 品目連動仕訳自動転記を担当する
export class PurchaseRecognitionCrudService {
  private query: PurchaseRecognitionQueryService;
  private save: PurchaseRecognitionSaveService;
  private deletion: PurchaseRecognitionDeleteService;
  private approval: PurchaseRecognitionApprovalService;
  private journal: PurchaseRecognitionJournalService;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.query = new PurchaseRecognitionQueryService(repo);
    this.save = new PurchaseRecognitionSaveService(repo, scope);
    this.deletion = new PurchaseRecognitionDeleteService(repo, scope);
    this.approval = new PurchaseRecognitionApprovalService(repo, scope);
    this.journal = new PurchaseRecognitionJournalService(repo);
  }

  searchRecognitions(c: AppContext, query: SearchPurchaseRecognitionsQuery, sort?: SortQuery) {
    return this.query.searchRecognitions(c, query, sort);
  }

  searchRecognitionsPage(
    c: AppContext,
    query: SearchPurchaseRecognitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchRecognitionsPage(c, query, params, sort);
  }

  // Item10: フロントの「発注から選択」ピッカー用。発注の各明細について、会社設定
  // (is_purchase_recognition_requires_receipt)に応じた基準数量(発注数量/入荷済数量)と
  // 既仕入済数量(APPROVED、RETURN分は減算)から残数量を計算して返す
  getOrderRecognitionProgress(c: AppContext, orderId: string) {
    return this.query.getOrderRecognitionProgress(c, orderId);
  }

  getRecognitionDetail(c: AppContext, id: string) {
    return this.query.getRecognitionDetail(c, id);
  }

  createRecognition(c: AppContext, formData: FormData, body: PurchaseRecognitionPayload) {
    return this.save.createRecognition(c, formData, body);
  }

  updateRecognition(
    c: AppContext,
    id: string,
    formData: FormData,
    body: PurchaseRecognitionPayload,
  ) {
    return this.save.updateRecognition(c, id, formData, body);
  }

  deleteRecognition(c: AppContext, id: string) {
    return this.deletion.deleteRecognition(c, id);
  }

  performRecognitionDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performRecognitionDeletion(c, id, knownSnapshot);
  }

  // 仕訳の材料(明細の行・借貸を反転する区分か・発注の前払による充当額)を集める。
  // 「伝票を選んで仕訳を作る」(V-4。routes/admin/journal-sources/document-posting.ts)が使う。
  // 仕訳は承認確定時には自動転記しない(選択して作成する)
  buildJournalInput(recognitionId: string, roundingMode: TaxRoundingMode = DEFAULT_TAX_ROUNDING_MODE) {
    return this.journal.buildJournalInput(recognitionId, roundingMode);
  }

  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestRecognitionDeletion(c: AppContext, id: string) {
    return this.deletion.requestRecognitionDeletion(c, id);
  }
}
