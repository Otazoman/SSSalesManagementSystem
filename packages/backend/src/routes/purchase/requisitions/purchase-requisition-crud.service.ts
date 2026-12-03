import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { PurchaseRequisitionPayload } from "./purchase-requisition.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SearchPurchaseRequisitionsQuery } from "./purchase-requisition.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import { PurchaseRequisitionQueryService } from "./purchase-requisition-query.service";
import { PurchaseRequisitionSaveService } from "./purchase-requisition-save.service";
import { PurchaseRequisitionDeleteService } from "./purchase-requisition-delete.service";
import { PurchaseRequisitionApprovalService } from "./purchase-requisition-approval.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item9 Phase3: quote-crud.service.tsと同じ方針(検索・詳細取得・CRUD・承認申請/削除申請の状態遷移)
export class PurchaseRequisitionCrudService {
  private query: PurchaseRequisitionQueryService;
  private save: PurchaseRequisitionSaveService;
  private deletion: PurchaseRequisitionDeleteService;
  private approval: PurchaseRequisitionApprovalService;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.query = new PurchaseRequisitionQueryService(repo);
    this.save = new PurchaseRequisitionSaveService(repo, scope);
    this.deletion = new PurchaseRequisitionDeleteService(repo, scope);
    this.approval = new PurchaseRequisitionApprovalService(repo, scope);
  }

  searchRequisitions(
    c: AppContext,
    query: SearchPurchaseRequisitionsQuery,
    sort?: SortQuery,
  ) {
    return this.query.searchRequisitions(c, query, sort);
  }

  searchRequisitionsPage(
    c: AppContext,
    query: SearchPurchaseRequisitionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchRequisitionsPage(c, query, params, sort);
  }

  getRequisitionDetail(c: AppContext, id: string) {
    return this.query.getRequisitionDetail(c, id);
  }

  createRequisition(c: AppContext, formData: FormData, body: PurchaseRequisitionPayload) {
    return this.save.createRequisition(c, formData, body);
  }

  updateRequisition(
    c: AppContext,
    id: string,
    formData: FormData,
    body: PurchaseRequisitionPayload,
  ) {
    return this.save.updateRequisition(c, id, formData, body);
  }

  // 購買申請の削除(直接削除。下書き(DRAFT)のみ許可。それ以外はrequestRequisitionDeletion経由の削除申請が必要)
  deleteRequisition(c: AppContext, id: string) {
    return this.deletion.deleteRequisition(c, id);
  }

  // 購買申請の物理削除本体(R2添付削除込み)。ステータスによるガードは行わない。
  // deleteRequisition(直接削除)・requestRequisitionDeletion(承認不要時)・
  // purchase-requisitions.adapter.ts(DELETE承認確定時)から呼ばれる
  performRequisitionDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performRequisitionDeletion(c, id, knownSnapshot);
  }

  // 購買申請の承認申請提出(DRAFT→PENDING_APPROVAL、承認機能OFFなら直接APPROVED)
  submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  // 購買申請の削除申請(DRAFTかつ未申請なら承認不要で直接削除、APPROVEDなら削除承認申請)
  requestRequisitionDeletion(c: AppContext, id: string) {
    return this.deletion.requestRequisitionDeletion(c, id);
  }
}
