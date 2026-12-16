import { drizzle } from "drizzle-orm/d1";
import { eq, sql, asc, inArray, sum, and } from "drizzle-orm";
import { count } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { findPartnerById, findUserByEmployeeNumber } from "../../../platform/repository/common-queries";
import { SearchPaymentQuery } from "./payment.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import { fetchInChunks, IN_CHUNK_SIZE } from "../../../platform/repository/chunked-fetch";
import { inJsonList } from "../../../platform/repository/in-json-list";
import type { BatchItem } from "drizzle-orm/batch";
import { RECONCILIATION_COUNTED_STATUSES } from "../../../workflow-engine/reconciliation-statuses";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

const PAYMENT_HEADERS_SORT_COLUMNS = {
  id: schema.paymentHeaders.id,
  title: schema.paymentHeaders.title,
  partnerId: schema.paymentHeaders.partnerId,
  mode: schema.paymentHeaders.mode,
  status: schema.paymentHeaders.status,
  paymentDate: schema.paymentHeaders.paymentDate,
  totalAmount: schema.paymentHeaders.totalAmount,
  reconciliationStatus: schema.paymentHeaders.reconciliationStatus,
  createdAt: schema.paymentHeaders.createdAt,
};

// Item10 Phase5: billing.repository.tsと同じ構成。payment_headers/payment_header_items/
// payment_disbursementsを担当する。purchase_recognitions自体への書き込み(paymentStatus更新)は
// 行わない(PurchaseRecognitionRepository.claimUnpaidRecognitions()を呼び出し元から使う方針)
export class PaymentRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  // REQ-026: 承認のアダプター(workflow-engine)から、取得済みの drizzle を使って作る
  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): PaymentRepository {
    const repo: PaymentRepository = Object.create(PaymentRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildConditions(params: SearchPaymentQuery) {
    const conditions = [];
    if (params.id) conditions.push(containsText(schema.paymentHeaders.id, params.id));
    if (params.title) conditions.push(containsText(schema.paymentHeaders.title, params.title));
    if (params.partnerId) conditions.push(eq(schema.paymentHeaders.partnerId, params.partnerId));
    if (params.mode) conditions.push(eq(schema.paymentHeaders.mode, params.mode));
    if (params.status) conditions.push(eq(schema.paymentHeaders.status, params.status));
    if (params.reconciliationStatus)
      conditions.push(eq(schema.paymentHeaders.reconciliationStatus, params.reconciliationStatus));

    if (params.startDate) {
      const startTimestamp = Math.floor(
        new Date(`${params.startDate}T00:00:00+09:00`).getTime() / 1000,
      );
      conditions.push(sql`${schema.paymentHeaders.paymentDate} >= ${startTimestamp}`);
    }
    if (params.endDate) {
      const end = new Date(`${params.endDate}T00:00:00+09:00`);
      end.setDate(end.getDate() + 1);
      const endTimestamp = Math.floor(end.getTime() / 1000);
      conditions.push(sql`${schema.paymentHeaders.paymentDate} < ${endTimestamp}`);
    }

    return conditions;
  }

  async findHeaders(params: SearchPaymentQuery, sort: SortQuery = {}) {
    const orderBy = buildOrderBy(sort, PAYMENT_HEADERS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.paymentHeaders)
      .where(combineConditions(this.buildConditions(params)));
    return await (orderBy ? base.orderBy(...orderBy) : base);
  }

  async findHeadersPage(
    params: SearchPaymentQuery,
    pagination: PaginationParams,
    sort: SortQuery = {},
  ) {
    const orderBy = buildOrderBy(sort, PAYMENT_HEADERS_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.paymentHeaders)
      .where(combineConditions(this.buildConditions(params)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(pagination.limit).offset(toOffset(pagination));
  }

  async countHeaders(params: SearchPaymentQuery): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.paymentHeaders)
      .where(combineConditions(this.buildConditions(params)));
    return result[0]?.value || 0;
  }

  async findHeaderById(id: string) {
    const res = await this.db
      .select()
      .from(schema.paymentHeaders)
      .where(eq(schema.paymentHeaders.id, id))
      .limit(1);
    return res[0] || null;
  }

  // ファームバンキング: 選択した支払ヘッダーを一括取得
  async findHeadersByIds(ids: string[]) {
    if (ids.length === 0) return [];
    return await this.db
      .select()
      .from(schema.paymentHeaders)
      .where(inJsonList(schema.paymentHeaders.id, ids));
  }

  async existsHeader(id: string) {
    const res = await this.db
      .select()
      .from(schema.paymentHeaders)
      .where(eq(schema.paymentHeaders.id, id))
      .limit(1);
    return res.length > 0;
  }

  async insertHeader(data: typeof schema.paymentHeaders.$inferInsert) {
    await this.db.insert(schema.paymentHeaders).values(data);
  }

  async updateHeader(id: string, data: Partial<typeof schema.paymentHeaders.$inferInsert>) {
    await this.db.update(schema.paymentHeaders).set(data).where(eq(schema.paymentHeaders.id, id));
  }

  async findItemsByHeaderId(paymentHeaderId: string) {
    return await this.db
      .select()
      .from(schema.paymentHeaderItems)
      .where(eq(schema.paymentHeaderItems.paymentHeaderId, paymentHeaderId))
      .orderBy(asc(schema.paymentHeaderItems.sortOrder));
  }

  async insertItem(data: typeof schema.paymentHeaderItems.$inferInsert) {
    await this.db.insert(schema.paymentHeaderItems).values(data);
  }

  // BUG-142: ヘッダと明細を1回のbatch(原子的)で登録する。明細の登録に失敗してもヘッダだけが残らない(billing.repository.ts insertHeaderWithItemsと同じ)
  async insertHeaderWithItems(
    header: typeof schema.paymentHeaders.$inferInsert,
    items: (typeof schema.paymentHeaderItems.$inferInsert)[],
  ) {
    await this.db.batch([
      this.db.insert(schema.paymentHeaders).values(header),
      ...items.map((item) => this.db.insert(schema.paymentHeaderItems).values(item)),
    ]);
  }

  // 詳細画面用: payment_header_itemsに紐づくpurchase_recognitions/item_receipt_headersの明細まで
  // 展開する。K-5-1/K-5-3: purchaseRecognitionId/itemReceiptIdどちらもnull(完全手動入力行)の場合に
  // 行自体が消えないよう、billing.repository.tsのfindItemsWithInvoiceDetailと同じくleftJoinにする。
  // K-5-2: purchase_recognitions.orderId経由でordersまでleftJoinし、前払実績(isPaid/paidAt)を
  // 画面側で参照できるようにする
  async findItemsWithReferenceDetail(paymentHeaderId: string) {
    return await this.db
      .select({
        paymentHeaderItem: schema.paymentHeaderItems,
        purchaseRecognition: schema.purchaseRecognitions,
        itemReceipt: schema.itemReceiptHeaders,
        advanceOrder: schema.orders,
      })
      .from(schema.paymentHeaderItems)
      .leftJoin(
        schema.purchaseRecognitions,
        eq(schema.paymentHeaderItems.purchaseRecognitionId, schema.purchaseRecognitions.id),
      )
      .leftJoin(
        schema.itemReceiptHeaders,
        eq(schema.paymentHeaderItems.itemReceiptId, schema.itemReceiptHeaders.id),
      )
      .leftJoin(schema.orders, eq(schema.purchaseRecognitions.orderId, schema.orders.id))
      .where(eq(schema.paymentHeaderItems.paymentHeaderId, paymentHeaderId))
      .orderBy(asc(schema.paymentHeaderItems.sortOrder));
  }

  // 支払確定の対象候補検証用: 指定id群のpurchase_recognitionsをそのまま取得する(読み取り専用。
  // paymentStatusの更新自体はPurchaseRecognitionRepository.claimUnpaidRecognitions()で行う)
  // BUG-153: IN句は80件ずつに分割して読む(D1 のバインド変数の上限 100 を超えないように)
  async findPurchaseRecognitionsByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) =>
      this.db
        .select()
        .from(schema.purchaseRecognitions)
        .where(inArray(schema.purchaseRecognitions.id, chunk)),
    );
  }

  // BUG-153: CSV の取込で、支払の明細をまとめて読む(IN 句は80件ずつ)
  async findItemsByHeaderIds(paymentHeaderIds: string[]) {
    return fetchInChunks(paymentHeaderIds, (chunk) =>
      this.db
        .select({
          paymentHeaderId: schema.paymentHeaderItems.paymentHeaderId,
          purchaseRecognitionId: schema.paymentHeaderItems.purchaseRecognitionId,
        })
        .from(schema.paymentHeaderItems)
        .where(inArray(schema.paymentHeaderItems.paymentHeaderId, chunk)),
    );
  }

  // BUG-153: 仕入が既にどの支払に入っているかをまとめて読む(IN 句は80件ずつ)
  async findItemsByPurchaseRecognitionIds(purchaseRecognitionIds: string[]) {
    return fetchInChunks(purchaseRecognitionIds, (chunk) =>
      this.db
        .select({
          paymentHeaderId: schema.paymentHeaderItems.paymentHeaderId,
          purchaseRecognitionId: schema.paymentHeaderItems.purchaseRecognitionId,
        })
        .from(schema.paymentHeaderItems)
        .where(inArray(schema.paymentHeaderItems.purchaseRecognitionId, chunk)),
    );
  }

  // K-5-2: 支払作成モーダルの「仕入から選択」タブ用候補一覧(未払・承認済みの仕入計上)
  async findUnpaidApprovedRecognitionsByPartnerId(partnerId: string) {
    return await this.db
      .select()
      .from(schema.purchaseRecognitions)
      .where(
        and(
          eq(schema.purchaseRecognitions.partnerId, partnerId),
          eq(schema.purchaseRecognitions.status, "APPROVED"),
          eq(schema.purchaseRecognitions.paymentStatus, "UNPAID"),
        ),
      );
  }

  // K-5-2: 指定id群の発注(前払判定用)。isPaid/paidAt/totalAmountのみ最小限取得する
  async findOrdersByIds(ids: string[]) {
    if (ids.length === 0) return [];
    return await this.db
      .select({
        id: schema.orders.id,
        isPaid: schema.orders.isPaid,
        paidAt: schema.orders.paidAt,
        totalAmount: schema.orders.totalAmount,
      })
      .from(schema.orders)
      .where(inJsonList(schema.orders.id, ids));
  }

  // K-5-1: 指定した検収記録id群のうち、既にいずれかの支払(payment_header_items.itemReceiptId)から
  // 参照済みのものをSetで返す(二重支払の起票を防ぐ)
  async findUsedItemReceiptIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db
      .select({ itemReceiptId: schema.paymentHeaderItems.itemReceiptId })
      .from(schema.paymentHeaderItems)
      .where(inJsonList(schema.paymentHeaderItems.itemReceiptId, ids));
    return new Set(rows.map((r) => r.itemReceiptId).filter((id): id is string => !!id));
  }

  // L-1-b: 検収記録に紐づく仕入計上(purchase_recognition_receipts経由)と、その支払状況。
  // 検収側の支払候補で「同じ納品の仕入が既に支払済み」の警告を出すために使う
  async findLinkedRecognitionsByReceiptIds(
    ids: string[],
  ): Promise<{ itemReceiptId: string; recognitionId: string; paymentStatus: string }[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({
        itemReceiptId: schema.purchaseRecognitionReceipts.itemReceiptId,
        recognitionId: schema.purchaseRecognitions.id,
        paymentStatus: schema.purchaseRecognitions.paymentStatus,
      })
      .from(schema.purchaseRecognitionReceipts)
      .innerJoin(
        schema.purchaseRecognitions,
        eq(schema.purchaseRecognitionReceipts.purchaseRecognitionId, schema.purchaseRecognitions.id),
      )
      .where(inJsonList(schema.purchaseRecognitionReceipts.itemReceiptId, ids));
    return rows;
  }

  // L-1-b: 仕入計上に紐づく検収記録id。仕入側の支払候補で「同じ納品の検収が既に支払対象」の警告に使う
  async findLinkedReceiptIdsByRecognitionIds(
    ids: string[],
  ): Promise<{ recognitionId: string; itemReceiptId: string }[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({
        recognitionId: schema.purchaseRecognitionReceipts.purchaseRecognitionId,
        itemReceiptId: schema.purchaseRecognitionReceipts.itemReceiptId,
      })
      .from(schema.purchaseRecognitionReceipts)
      .where(inJsonList(schema.purchaseRecognitionReceipts.purchaseRecognitionId, ids));
    return rows;
  }

  async findPartnerById(id: string) {
    return findPartnerById(this.db, id);
  }

  async findUserByEmployeeNumber(empNo: string) {
    return findUserByEmployeeNumber(this.db, empNo);
  }

  // --- 手動消込(payment_disbursements) ---

  async findDisbursementsByHeaderId(paymentHeaderId: string) {
    return await this.db
      .select()
      .from(schema.paymentDisbursements)
      .where(eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId));
  }

  // TSK-016: CSV の取込で、支払の支払消込をまとめて読む(IN 句は80件ずつ)
  async findDisbursementsByHeaderIds(paymentHeaderIds: string[]) {
    return fetchInChunks(paymentHeaderIds, (chunk) =>
      this.db.select().from(schema.paymentDisbursements).where(inArray(schema.paymentDisbursements.paymentHeaderId, chunk)),
    );
  }

  async insertDisbursement(data: typeof schema.paymentDisbursements.$inferInsert) {
    await this.db.insert(schema.paymentDisbursements).values(data);
  }

  // REQ-018: 消込額は承認済みの支払だけを合計する(承認機能が OFF の時は全て承認済み)。
  // REQ-030 手順2: 取消申請中の支払も、取消が承認されるまで数える
  // REQ-030 手順4b: 支払に差額(不足を消込に含めた分)を足し、この支払への返金(承認済み)を引く
  async sumReconciledAmount(paymentHeaderId: string): Promise<number> {
    const rows = await this.db
      .select({ total: sql<number>`COALESCE(SUM(${schema.paymentDisbursements.amount} + ${schema.paymentDisbursements.adjustmentAmount}), 0)` })
      .from(schema.paymentDisbursements)
      .where(
        and(
          eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId),
          inArray(schema.paymentDisbursements.approvalStatus, [...RECONCILIATION_COUNTED_STATUSES]),
        ),
      );
    return Number(rows[0]?.total || 0) - (await this.sumRefundedAmount(paymentHeaderId));
  }

  // REQ-030 手順4b: この支払(合計がマイナス)への返金(仕入先から)の合計
  async sumRefundedAmount(paymentHeaderId: string, approvalStatus = "APPROVED"): Promise<number> {
    const rows = await this.db
      .select({ total: sum(schema.refunds.amount) })
      .from(schema.refunds)
      .where(
        and(
          eq(schema.refunds.sourceType, "PAYMENT"),
          eq(schema.refunds.sourceId, paymentHeaderId),
          eq(schema.refunds.approvalStatus, approvalStatus),
        ),
      );
    return Number(rows[0]?.total || 0);
  }

  // REQ-030 手順4b: 複数の支払への承認済みの返金の合計(CSV の取込で、件数によらず D1 を使う回数を一定にするため、まとめて読む)
  async sumRefundedAmountsByHeaderIds(paymentHeaderIds: string[]): Promise<Map<string, number>> {
    const rows = await fetchInChunks(paymentHeaderIds, (chunk) =>
      this.db
        .select({ sourceId: schema.refunds.sourceId, total: sum(schema.refunds.amount) })
        .from(schema.refunds)
        .where(
          and(
            eq(schema.refunds.sourceType, "PAYMENT"),
            inArray(schema.refunds.sourceId, chunk),
            eq(schema.refunds.approvalStatus, "APPROVED"),
          ),
        )
        .groupBy(schema.refunds.sourceId),
    );
    return new Map(rows.map((r) => [r.sourceId, Number(r.total || 0)]));
  }

  // REQ-018: 承認申請中の支払の合計(未消込額から引いて、二重に記録しないようにする)
  async sumPendingAmount(paymentHeaderId: string): Promise<number> {
    return this.sumDisbursementAmount(paymentHeaderId, "PENDING");
  }

  private async sumDisbursementAmount(paymentHeaderId: string, approvalStatus: string): Promise<number> {
    // REQ-030 手順4b: 差額(不足を消込に含めた分)も数える
    const rows = await this.db
      .select({ total: sql<number>`COALESCE(SUM(${schema.paymentDisbursements.amount} + ${schema.paymentDisbursements.adjustmentAmount}), 0)` })
      .from(schema.paymentDisbursements)
      .where(
        and(
          eq(schema.paymentDisbursements.paymentHeaderId, paymentHeaderId),
          eq(schema.paymentDisbursements.approvalStatus, approvalStatus),
        ),
      );
    return Number(rows[0]?.total || 0);
  }

  // REQ-030 手順2: 支払消込の取消・支払の削除で使う
  async findDisbursementById(id: string) {
    const [row] = await this.db
      .select()
      .from(schema.paymentDisbursements)
      .where(eq(schema.paymentDisbursements.id, id))
      .limit(1);
    return row ?? null;
  }

  // REQ-030 手順3b: 単体支払の紐づけで作った支払消込
  async findDisbursementByCashDisbursementId(cashDisbursementId: string) {
    const [row] = await this.db
      .select()
      .from(schema.paymentDisbursements)
      .where(eq(schema.paymentDisbursements.cashDisbursementId, cashDisbursementId))
      .limit(1);
    return row ?? null;
  }

  async updateDisbursementApprovalStatus(id: string, approvalStatus: string) {
    await this.db
      .update(schema.paymentDisbursements)
      .set({ approvalStatus })
      .where(eq(schema.paymentDisbursements.id, id));
  }

  // REQ-030 手順2: 支払の削除(明細・支払消込は外部キーの cascade で消える)
  async deleteHeader(id: string) {
    await this.db.delete(schema.paymentHeaders).where(eq(schema.paymentHeaders.id, id));
  }

  // REQ-030 手順2: 支払を削除した時、つないでいた仕入を未払に戻す
  // BUG-153: IN句は80件ずつに分割し、分割分の更新は1回の batch で行う(recordWritesForBatch の記録中も batch として記録される)
  async markRecognitionsAsUnpaid(ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const statements: BatchItem<"sqlite">[] = [];
    for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
      statements.push(
        this.db
          .update(schema.purchaseRecognitions)
          .set({ paymentStatus: "UNPAID" })
          .where(inArray(schema.purchaseRecognitions.id, unique.slice(i, i + IN_CHUNK_SIZE))),
      );
    }
    await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

  // REQ-018: 承認の申請を作れなかった時に、記録した支払を取り消す(REQ-030 手順2: 支払消込の取消でも使う)
  async deleteDisbursement(id: string) {
    await this.db.delete(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.id, id));
  }

  // --- CSVエクスポート用 ---

  // PERF-14: 一覧と同じ検索条件で支払を絞る(明細は絞らず、支払の全行を出す)
  async findExportHeadersWithItems(params: SearchPaymentQuery = {}) {
    return await this.db
      .select()
      .from(schema.paymentHeaders)
      .leftJoin(
        schema.paymentHeaderItems,
        eq(schema.paymentHeaders.id, schema.paymentHeaderItems.paymentHeaderId),
      )
      .where(combineConditions(this.buildConditions(params)))
      .orderBy(asc(schema.paymentHeaders.id), asc(schema.paymentHeaderItems.sortOrder)) // PERF-14: 上限+1 行まで取得(超えたら service で 400)
      .limit(LIST_CSV_FETCH_LIMIT);
  }

  async findExportDisbursements() {
    return await this.db
      .select()
      .from(schema.paymentDisbursements)
      .orderBy(asc(schema.paymentDisbursements.paymentHeaderId)) // PERF-14: 上限+1 行まで取得(超えたら service で 400)
      .limit(LIST_CSV_FETCH_LIMIT);
  }

  async upsertHeaderFromCsv(data: typeof schema.paymentHeaders.$inferInsert) {
    await this.db
      .insert(schema.paymentHeaders)
      .values(data)
      .onConflictDoUpdate({
        target: schema.paymentHeaders.id,
        set: {
          title: data.title,
          partnerId: data.partnerId,
          paymentDate: data.paymentDate,
          mode: data.mode,
          periodStart: data.periodStart,
          periodEnd: data.periodEnd,
          status: data.status,
          totalAmount: data.totalAmount,
          taxAmount: data.taxAmount,
          reconciledAmount: data.reconciledAmount,
          reconciliationStatus: data.reconciliationStatus,
          memo: data.memo,
          updatedBy: data.updatedBy,
          updatedAt: data.updatedAt,
        },
      });
  }

  async deleteItemsByHeaderId(paymentHeaderId: string) {
    await this.db
      .delete(schema.paymentHeaderItems)
      .where(eq(schema.paymentHeaderItems.paymentHeaderId, paymentHeaderId));
  }
}
