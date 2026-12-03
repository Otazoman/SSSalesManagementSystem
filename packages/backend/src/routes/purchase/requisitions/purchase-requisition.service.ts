import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import {
  SearchPurchaseRequisitionsQuery,
  PurchaseRequisitionPayload,
} from "./purchase-requisition.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { PurchaseRequisitionCrudService } from "./purchase-requisition-crud.service";
import { PurchaseRequisitionCsvService } from "./purchase-requisition-csv.service";
import { NotFoundError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// quote.service.tsと同じ方針。薄いファサードとして残し、index.ts・
// workflow-engine/target-adapters/purchase-requisitions.adapter.tsからの呼び出し方を一切変更しない
export class PurchaseRequisitionService {
  private crud: PurchaseRequisitionCrudService;
  private csv: PurchaseRequisitionCsvService;
  private repo: PurchaseRequisitionRepository;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.crud = new PurchaseRequisitionCrudService(repo, scope);
    this.csv = new PurchaseRequisitionCsvService(repo, scope);
  }

  searchRequisitions(query: SearchPurchaseRequisitionsQuery, sort?: SortQuery) {
    return this.crud.searchRequisitions(query, sort);
  }

  searchRequisitionsPage(
    query: SearchPurchaseRequisitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.crud.searchRequisitionsPage(query, params, sort);
  }

  getRequisitionDetail(c: AppContext, id: string) {
    return this.crud.getRequisitionDetail(c, id);
  }

  createRequisition(c: AppContext, formData: FormData, body: PurchaseRequisitionPayload) {
    return this.crud.createRequisition(c, formData, body);
  }

  updateRequisition(
    id: string,
    formData: FormData,
    body: PurchaseRequisitionPayload,
  ) {
    return this.crud.updateRequisition(id, formData, body);
  }

  deleteRequisition(id: string) {
    return this.crud.deleteRequisition(id);
  }

  performRequisitionDeletion(id: string, knownSnapshot?: any) {
    return this.crud.performRequisitionDeletion(id, knownSnapshot);
  }

  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.crud.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  requestRequisitionDeletion(c: AppContext, id: string) {
    return this.crud.requestRequisitionDeletion(c, id);
  }

  exportCsv() {
    return this.csv.exportCsv();
  }

  bulkImportCsv(file: File) {
    return this.csv.bulkImportCsv(file);
  }

  async getDownloadStream(id: string, attachmentId: string) {
    const attachment = await this.repo.findAttachmentByIdAndRequisitionId(
      attachmentId,
      id,
    );
    if (!attachment || !attachment.attachmentR2Path) {
      throw new NotFoundError("対象の添付ファイルが見つかりません");
    }
    return { attachment };
  }
}
