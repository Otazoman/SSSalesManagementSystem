import { PurchaseOrderRepository } from "./purchase-order.repository";
import { PurchaseOrderPayload, UpdateDeliveryDatesInput } from "./purchase-order.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SearchOrdersQuery } from "./purchase-order.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import { PurchaseOrderQueryService } from "./purchase-order-query.service";
import { PurchaseOrderSaveService } from "./purchase-order-save.service";
import { PurchaseOrderDeleteService } from "./purchase-order-delete.service";
import { PurchaseOrderApprovalService } from "./purchase-order-approval.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// purchase-requisition-crud.service.tsと同じ方針(検索・詳細取得・CRUD・承認申請/削除申請の状態遷移)。
// ファイル構成はsales-order-crud.service.tsをテンプレートにしつつ、発注に存在しない概念
// (与信確認・倉庫単位在庫引当・バックオーダー)は移植しない
export class PurchaseOrderCrudService {
  private query: PurchaseOrderQueryService;
  private save: PurchaseOrderSaveService;
  private deletion: PurchaseOrderDeleteService;
  private approval: PurchaseOrderApprovalService;

  constructor(repo: PurchaseOrderRepository, scope: RequestScope) {
    this.query = new PurchaseOrderQueryService(repo);
    this.save = new PurchaseOrderSaveService(repo, scope);
    this.deletion = new PurchaseOrderDeleteService(repo, scope);
    this.approval = new PurchaseOrderApprovalService(repo, scope);
  }

  searchOrders(c: AppContext, query: SearchOrdersQuery, sort?: SortQuery) {
    return this.query.searchOrders(c, query, sort);
  }

  searchOrdersPage(
    c: AppContext,
    query: SearchOrdersQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchOrdersPage(c, query, params, sort);
  }

  getOrderDetail(c: AppContext, id: string) {
    return this.query.getOrderDetail(c, id);
  }

  createOrder(c: AppContext, formData: FormData, body: PurchaseOrderPayload) {
    return this.save.createOrder(c, formData, body);
  }

  updateOrder(c: AppContext, id: string, formData: FormData, body: PurchaseOrderPayload) {
    return this.save.updateOrder(c, id, formData, body);
  }

  // 新規要望(2026-10-18): 明細の希望納期・回答納期のみを更新する。納期は仕入先からの回答で
  // 承認後に変わるのが通常のため、承認済みでも変更申請なしで更新できる(ユーザー確認済み)。
  // 金額・数量等は対象外(従来どおり変更申請が必要)。承認処理中は、承認確定時に申請内容の明細で
  // 置き換わり今回の更新が失われるため受け付けない
  updateDeliveryDates(c: AppContext, id: string, body: UpdateDeliveryDatesInput) {
    return this.save.updateDeliveryDates(c, id, body);
  }

  // 発注の削除(直接削除。下書き(DRAFT)のみ許可。それ以外はrequestOrderDeletion経由の削除申請が必要)
  deleteOrder(c: AppContext, id: string) {
    return this.deletion.deleteOrder(c, id);
  }

  // 発注の物理削除本体(R2添付削除込み)。ステータスによるガードは行わない。
  // deleteOrder(直接削除)・requestOrderDeletion(承認不要時)・
  // purchase-orders.adapter.ts(DELETE承認確定時)から呼ばれる
  performOrderDeletion(c: AppContext, id: string, knownSnapshot?: any) {
    return this.deletion.performOrderDeletion(c, id, knownSnapshot);
  }

  // 発注の承認申請提出(DRAFT→PENDING_APPROVAL、承認機能OFFなら直接APPROVED)
  submitForApproval(c: AppContext, id: string, applicantDepartmentSurrogateId?: string | null) {
    return this.approval.submitForApproval(c, id, applicantDepartmentSurrogateId);
  }

  // 発注の削除申請(DRAFTかつ未申請なら承認不要で直接削除、APPROVEDなら削除承認申請)
  requestOrderDeletion(c: AppContext, id: string) {
    return this.deletion.requestOrderDeletion(c, id);
  }
}
