import { PaymentRepository } from "./payment.repository";
import { CreatePaymentPayload } from "./payment.schema";
import { PaginationParams } from "../../../platform/http/pagination";
import { SearchPaymentQuery } from "./payment.schema";
import { SortQuery } from "../../../platform/http/sort";
import type { AppContext } from "../../../platform/http/app-context";
import { PaymentCrudQueryService } from "./payment-crud-query.service";
import { PaymentReceiptLinkService } from "./payment-crud-receipt-link.service";
import { PaymentCreateService } from "./payment-crud-create.service";
import { PaymentAdvanceService } from "./payment-crud-advance.service";
import { PaymentDeleteService } from "./payment-crud-delete.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// Item10 Phase5: 既にAPPROVED確定済みのpurchase_recognitionsを束ねて支払(payment_headers)を
// 確定する。billing-crud.service.tsと対称。承認ワークフローは持たない(束ねる対象自体が承認済みのため)
export class PaymentCrudService {
  private query: PaymentCrudQueryService;
  private receiptLink: PaymentReceiptLinkService;
  private create: PaymentCreateService;
  private advance: PaymentAdvanceService;
  private deletion: PaymentDeleteService;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.query = new PaymentCrudQueryService(repo);
    this.receiptLink = new PaymentReceiptLinkService(repo);
    this.create = new PaymentCreateService(repo);
    this.advance = new PaymentAdvanceService(repo, scope);
    this.deletion = new PaymentDeleteService(repo, scope);
  }

  searchHeaders(c: AppContext, query: SearchPaymentQuery, sort?: SortQuery) {
    return this.query.searchHeaders(c, query, sort);
  }

  searchHeadersPage(
    c: AppContext,
    query: SearchPaymentQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    return this.query.searchHeadersPage(c, query, params, sort);
  }

  getPaymentDetail(c: AppContext, id: string) {
    return this.query.getPaymentDetail(c, id);
  }

  createPayment(c: AppContext, body: CreatePaymentPayload) {
    return this.create.createPayment(c, body);
  }

  // K-5-1: 支払作成モーダルの「検収から選択」タブ用候補一覧。承認済み・対象取引先・未使用
  // (他の支払からまだ参照されていない)の検収記録を返し、発注紐付きで金額が自動計算できるものは
  // computedAmount/computedTaxAmountを添えて返す(発注非依存の検収はrequiresManualAmount=trueとし、
  // フロント側で金額入力欄を表示する)
  listCandidateItemReceipts(c: AppContext, partnerId: string) {
    return this.receiptLink.listCandidateItemReceipts(c, partnerId);
  }

  createAdvancePayment(c: AppContext, orderId: string) {
    return this.advance.createAdvancePayment(c, orderId);
  }

  // K-5-2: 支払作成モーダルの「仕入から選択」タブ用候補一覧。未払・承認済みの仕入計上を返し、
  // 紐づく発注が前払済み(isPaid=true)の場合はisAdvancePrepaid=trueを添える(この場合、実際に
  // 支払対象へ選択すると金額¥0の明細が作成される。createPaymentのrecognitionLines算出と同じ判定)
  listCandidateRecognitions(c: AppContext, partnerId: string) {
    return this.query.listCandidateRecognitions(c, partnerId);
  }

  deletePayment(c: AppContext, id: string) {
    return this.deletion.deletePayment(c, id);
  }
}
