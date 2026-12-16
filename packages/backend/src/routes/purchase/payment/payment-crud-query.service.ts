import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SearchPaymentQuery } from "./payment.schema";
import { SortQuery } from "../../../platform/http/sort";
import { RefundsRepository } from "../../../platform/refunds/refunds.repository";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 支払の一覧・詳細、仕入の候補の一覧(読み取りのみ)
export class PaymentCrudQueryService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async searchHeaders(query: SearchPaymentQuery, sort?: SortQuery) {
    const result = await this.repo.findHeaders(query, sort);
    this.scope.recordAudit(
      "SEARCH_PAYMENT_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
    },
    );
    return result;
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async searchHeadersAll(query: SearchPaymentQuery) {
    const result = assertBulkSelectLimit(await this.repo.findHeadersPage(query, BULK_SELECT_FETCH));
    this.scope.recordAudit(
      "SEARCH_PAYMENT_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
    },
    );
    return { items: result };
  }

  async searchHeadersPage(
    query: SearchPaymentQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [result, total] = await Promise.all([
      this.repo.findHeadersPage(query, params, sort),
      this.repo.countHeaders(query),
    ]);
    this.scope.recordAudit(
      "SEARCH_PAYMENT_LIST", RESOURCE_KEY, "SEARCH_OPERATION", null, {
      searchConditions: { ...query },
      viewedRecordCount: result.length,
    },
    );
    return buildListResponse(result, buildPaginationMeta(params, total));
  }

  async getPaymentDetail(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) return null;

    const itemRows = await this.repo.findItemsWithReferenceDetail(id);
    const disbursements = await this.repo.findDisbursementsByHeaderId(id);
    // REQ-030 手順4b: この支払(合計がマイナス)への仕入先からの返金
    const refunds = await new RefundsRepository(this.scope.env.DB).findMany("FROM_SUPPLIER", { sourceType: "PAYMENT", sourceId: id });

    return {
      ...header,
      // K-5-2: purchaseRecognitionに紐づく発注の前払実績(isPaid/paidAt/totalAmount)を
      // advanceOrderとして添える(purchaseRecognitionId経由以外の行、または前払でない発注はnull)
      items: itemRows.map((row) => ({
        ...row.paymentHeaderItem,
        purchaseRecognition: row.purchaseRecognition,
        itemReceipt: row.itemReceipt,
        advanceOrder: row.advanceOrder?.isPaid ? row.advanceOrder : null,
      })),
      disbursements,
      refunds,
    };
  }

  // K-5-2: 支払作成モーダルの「仕入から選択」タブ用候補一覧。未払・承認済みの仕入計上を返し、
  // 紐づく発注が前払済み(isPaid=true)の場合はisAdvancePrepaid=trueを添える(この場合、実際に
  // 支払対象へ選択すると金額¥0の明細が作成される。createPaymentのrecognitionLines算出と同じ判定)
  async listCandidateRecognitions(partnerId: string) {
    if (!partnerId) return [];

    const candidates = await this.repo.findUnpaidApprovedRecognitionsByPartnerId(partnerId);
    if (candidates.length === 0) return [];

    const orderIds = candidates.map((r) => r.orderId).filter((id): id is string => !!id);
    const orders = await this.repo.findOrdersByIds(orderIds);
    const prepaidOrdersById = new Map(orders.filter((o) => o.isPaid).map((o) => [o.id, o]));

    // L-1-b: 紐づく検収記録が既に支払対象になっていれば警告用に添える(選択自体は可能)
    const links = await this.repo.findLinkedReceiptIdsByRecognitionIds(candidates.map((r) => r.id));
    const usedReceiptIds = await this.repo.findUsedItemReceiptIds(links.map((l) => l.itemReceiptId));
    const receiptIdsByRecognition = new Map<string, string[]>();
    for (const link of links) {
      const list = receiptIdsByRecognition.get(link.recognitionId) ?? [];
      list.push(link.itemReceiptId);
      receiptIdsByRecognition.set(link.recognitionId, list);
    }

    return candidates.map((rec) => {
      const advanceOrder = rec.orderId ? prepaidOrdersById.get(rec.orderId) : undefined;
      const linkedReceiptIds = receiptIdsByRecognition.get(rec.id) ?? [];
      return {
        linkedReceiptIds,
        linkedReceiptPaid: linkedReceiptIds.some((id) => usedReceiptIds.has(id)),
        id: rec.id,
        title: rec.title,
        partnerId: rec.partnerId,
        recognitionDate: rec.recognitionDate,
        // BUG-057: 赤伝(返品・値引・訂正)は支払額から差し引くため、画面で区別できるよう伝票区分を返す
        documentType: rec.documentType,
        totalAmount: rec.totalAmount,
        taxAmount: rec.taxAmount,
        isAdvancePrepaid: !!advanceOrder,
        advanceOrderId: advanceOrder?.id ?? null,
        advancePaidAt: advanceOrder?.paidAt ?? null,
      };
    });
  }
}
