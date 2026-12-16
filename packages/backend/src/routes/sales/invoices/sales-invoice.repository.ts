import { drizzle } from "drizzle-orm/d1";
import { selectServiceItemIds } from "../../../platform/inventory/service-items";
import { sql, eq, and, asc, desc, inArray, sum, not, isNotNull, or } from "drizzle-orm";
import { count } from "drizzle-orm";
import * as schema from "../../../db/schema";
import type { BatchItem } from "drizzle-orm/batch";
import { findActiveContactsByPartnerId, findItemAccountCodes, findMailTemplate, findTaxCategoryRates, findUnitNames, findUserByEmployeeNumber } from "../../../platform/repository/common-queries";
import { salesInvoiceContactDocumentType } from "../../../constants/contact-document-types";
import { SearchSalesInvoicesQuery } from "./sales-invoice.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { fetchInChunks, IN_CHUNK_SIZE } from "../../../platform/repository/chunked-fetch";
import { inJsonList } from "../../../platform/repository/in-json-list";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

// ヘッダクリックソートの許可カラム(quote.repository.tsと同じ方針)
const SALES_INVOICES_SORT_COLUMNS = {
  id: schema.salesInvoices.id,
  title: schema.salesInvoices.title,
  partnerId: schema.salesInvoices.partnerId,
  status: schema.salesInvoices.status,
  documentType: schema.salesInvoices.documentType,
  invoiceDate: schema.salesInvoices.invoiceDate,
  totalAmount: schema.salesInvoices.totalAmount,
  billingStatus: schema.salesInvoices.billingStatus,
  createdAt: schema.salesInvoices.createdAt,
  salesPersonEmployeeNumber: schema.salesInvoices.salesPersonEmployeeNumber,
  inputPersonEmployeeNumber: schema.salesInvoices.inputPersonEmployeeNumber,
};

export class SalesInvoiceRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  // BUG-056・BUG-065: 品目マスタでサービス(isService)の品目id(在庫・出荷・入荷の対象外。platform/inventory/service-items.ts)
  async findServiceItemIds(itemIds: Array<string | null | undefined>): Promise<Set<string>> {
    return selectServiceItemIds(this.db, itemIds);
  }

  /**
   * 既にDrizzle化済みのdbインスタンスから構築する(workflow-engine/target-adapters等向け)。
   */
  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): SalesInvoiceRepository {
    const repo: SalesInvoiceRepository = Object.create(SalesInvoiceRepository.prototype);
    repo.db = db;
    return repo;
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  private buildConditions(params: SearchSalesInvoicesQuery) {
    const conditions = [];
    if (params.id) conditions.push(containsText(schema.salesInvoices.id, params.id));
    // BUG-162: 番号(id)または件名(title)の部分一致(一覧から伝票を選ぶ画面用。他の条件とは AND)
    if (params.keyword)
      conditions.push(
        or(containsText(schema.salesInvoices.id, params.keyword), containsText(schema.salesInvoices.title, params.keyword)),
      );
    if (params.title)
      conditions.push(containsText(schema.salesInvoices.title, params.title));
    if (params.partnerId)
      conditions.push(eq(schema.salesInvoices.partnerId, params.partnerId));
    if (params.salesOrderId)
      conditions.push(eq(schema.salesInvoices.salesOrderId, params.salesOrderId));
    if (params.status && params.status !== "all")
      conditions.push(eq(schema.salesInvoices.status, params.status));
    if (params.documentType)
      conditions.push(eq(schema.salesInvoices.documentType, params.documentType));
    if (params.billingStatus)
      conditions.push(eq(schema.salesInvoices.billingStatus, params.billingStatus));
    // BUG-127: 請求の候補から、前受済みの受注から作った売上(SALE)を除く(返品・値引・赤伝(訂正)は通常どおり請求で差し引く)
    if (params.billable === "true") {
      conditions.push(
        not(
          and(
            eq(schema.salesInvoices.documentType, "SALE"),
            isNotNull(schema.salesInvoices.salesOrderId),
            inArray(
              schema.salesInvoices.salesOrderId,
              this.db
                .select({ id: schema.salesOrders.id })
                .from(schema.salesOrders)
                .where(eq(schema.salesOrders.isPrepaid, true)),
            ),
          )!,
        ),
      );
    }

    if (params.startDate) {
      const startTimestamp = Math.floor(
        new Date(`${params.startDate}T00:00:00+09:00`).getTime() / 1000,
      );
      conditions.push(sql`${schema.salesInvoices.createdAt} >= ${startTimestamp}`);
    }
    if (params.endDate) {
      const end = new Date(`${params.endDate}T00:00:00+09:00`);
      end.setDate(end.getDate() + 1);
      const endTimestamp = Math.floor(end.getTime() / 1000);
      conditions.push(sql`${schema.salesInvoices.createdAt} < ${endTimestamp}`);
    }

    if (params.salesPerson) {
      conditions.push(
        eq(schema.salesInvoices.salesPersonEmployeeNumber, params.salesPerson),
      );
    }

    if (params.itemName) {
      const matching = this.db
        .select({ salesInvoiceId: schema.salesInvoiceItems.salesInvoiceId })
        .from(schema.salesInvoiceItems)
        .where(containsText(schema.salesInvoiceItems.itemName, params.itemName));
      conditions.push(inArray(schema.salesInvoices.id, matching));
    }

    return conditions;
  }

  async findInvoices(params: SearchSalesInvoicesQuery, sort: SortQuery = {}) {
    const orderBy = buildOrderBy(sort, SALES_INVOICES_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.salesInvoices)
      .where(combineConditions(this.buildConditions(params)));
    return await (orderBy ? base.orderBy(...orderBy) : base);
  }

  async findInvoicesPage(
    params: SearchSalesInvoicesQuery,
    pagination: PaginationParams,
    sort: SortQuery = {},
  ) {
    const orderBy = buildOrderBy(sort, SALES_INVOICES_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.salesInvoices)
      .where(combineConditions(this.buildConditions(params)));
    const q = orderBy ? base.orderBy(...orderBy) : base;
    return await q.limit(pagination.limit).offset(toOffset(pagination));
  }

  async countInvoices(params: SearchSalesInvoicesQuery): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.salesInvoices)
      .where(combineConditions(this.buildConditions(params)));
    return result[0]?.value || 0;
  }

  async findAttachmentsByInvoiceIds(invoiceIds: string[]) {
    if (invoiceIds.length === 0) return [];
    return await this.db
      .select()
      .from(schema.salesInvoiceAttachments)
      .where(inJsonList(schema.salesInvoiceAttachments.salesInvoiceId, invoiceIds));
  }

  // PERF-14: 一覧と同じ検索条件で売上を絞る(明細は絞らず、売上の全行を出す)
  async findExportInvoicesWithDetails(params: SearchSalesInvoicesQuery = {}) {
    return await this.db
      .select()
      .from(schema.salesInvoices)
      .leftJoin(
        schema.salesInvoiceItems,
        eq(schema.salesInvoices.id, schema.salesInvoiceItems.salesInvoiceId),
      )
      .where(combineConditions(this.buildConditions(params)))
      .orderBy(asc(schema.salesInvoices.id), asc(schema.salesInvoiceItems.sortOrder)) // PERF-14: 上限+1 行まで取得(超えたら service で 400)
      .limit(LIST_CSV_FETCH_LIMIT);
  }

  async findUserByEmployeeNumber(empNo: string) {
    return findUserByEmployeeNumber(this.db, empNo);
  }

  async upsertInvoiceFromCsv(data: typeof schema.salesInvoices.$inferInsert) {
    await this.db
      .insert(schema.salesInvoices)
      .values(data)
      .onConflictDoUpdate({
        target: schema.salesInvoices.id,
        set: {
          title: data.title,
          partnerId: data.partnerId,
          salesOrderId: data.salesOrderId,
          companyDepartment: data.companyDepartment,
          invoiceDate: data.invoiceDate,
          status: data.status,
          documentType: data.documentType,
          originalInvoiceId: data.originalInvoiceId,
          totalAmount: data.totalAmount,
          taxAmount: data.taxAmount,
          memo: data.memo,
          salesPersonEmployeeNumber: data.salesPersonEmployeeNumber,
          inputPersonEmployeeNumber: data.inputPersonEmployeeNumber,
          billingStatus: data.billingStatus,
          updatedBy: data.updatedBy,
          updatedAt: data.updatedAt,
        },
      });
  }

  // 明細クリア(quote.repository.tsのdeleteQuoteItemsと異なり、salesInvoiceItemsを直接参照する
  // FKはまだ存在しないため退避処理は不要)
  // TSK-023: 承認機能が有効な間の CSV 取込で、既存の売上の状態を ID ごとにまとめて読む(存在しない ID は Map に入らない)
  async findInvoiceStatusesByIds(salesInvoiceIds: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(salesInvoiceIds, (chunk) =>
      this.db
        .select({ id: schema.salesInvoices.id, status: schema.salesInvoices.status })
        .from(schema.salesInvoices)
        .where(inArray(schema.salesInvoices.id, chunk)),
    );
    return new Map(rows.map((row) => [row.id, row.status]));
  }

  async deleteInvoiceItems(salesInvoiceId: string) {
    await this.db
      .delete(schema.salesInvoiceItems)
      .where(eq(schema.salesInvoiceItems.salesInvoiceId, salesInvoiceId));
  }

  // BUG-048: 承認済みの伝票の変更申請の承認時に、ヘッダーの更新・明細の入れ替え・履歴を1回の batch で書き込む
  // (以前は1つずつ書き込んでいたため、途中で失敗すると明細が消えたままになりえた)。itemRows が null なら明細は変えない
  async applyApprovedUpdate(
    salesInvoiceId: string,
    header: Partial<typeof schema.salesInvoices.$inferInsert>,
    itemRows: (typeof schema.salesInvoiceItems.$inferInsert)[] | null,
    history: typeof schema.salesInvoiceHistoryLogs.$inferInsert,
  ) {
    const statements: BatchItem<"sqlite">[] = [
      this.db.update(schema.salesInvoices).set(header).where(eq(schema.salesInvoices.id, salesInvoiceId)),
    ];
    if (itemRows) {
      statements.push(this.db.delete(schema.salesInvoiceItems).where(eq(schema.salesInvoiceItems.salesInvoiceId, salesInvoiceId)));
      for (const row of itemRows) statements.push(this.db.insert(schema.salesInvoiceItems).values(row));
    }
    statements.push(this.db.insert(schema.salesInvoiceHistoryLogs).values(history));
    await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

  async insertInvoiceItem(itemData: typeof schema.salesInvoiceItems.$inferInsert) {
    await this.db.insert(schema.salesInvoiceItems).values(itemData);
  }

  async findInvoiceById(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesInvoices)
      .where(eq(schema.salesInvoices.id, id))
      .limit(1);
    return res[0] || null;
  }

  async findInvoiceItems(salesInvoiceId: string) {
    return await this.db
      .select()
      .from(schema.salesInvoiceItems)
      .where(eq(schema.salesInvoiceItems.salesInvoiceId, salesInvoiceId))
      .orderBy(asc(schema.salesInvoiceItems.sortOrder));
  }

  async findInvoiceAttachments(salesInvoiceId: string) {
    return await this.db
      .select()
      .from(schema.salesInvoiceAttachments)
      .where(eq(schema.salesInvoiceAttachments.salesInvoiceId, salesInvoiceId));
  }

  async existsInvoice(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesInvoices)
      .where(eq(schema.salesInvoices.id, id))
      .limit(1);
    return res.length > 0;
  }

  async insertInvoice(data: typeof schema.salesInvoices.$inferInsert) {
    await this.db.insert(schema.salesInvoices).values(data);
  }

  async insertInvoiceAttachment(data: typeof schema.salesInvoiceAttachments.$inferInsert) {
    await this.db.insert(schema.salesInvoiceAttachments).values(data);
  }

  async updateInvoice(id: string, data: Partial<typeof schema.salesInvoices.$inferInsert>) {
    await this.db
      .update(schema.salesInvoices)
      .set(data)
      .where(eq(schema.salesInvoices.id, id));
  }

  // 2026-10-18(BUG-068): 保存で既存の添付の行(ID・種類・登録者)を保ったまま更新・削除するため(platform/r2/sync-attachments.ts)
  async updateInvoiceAttachment(attachmentId: string, data: Partial<typeof schema.salesInvoiceAttachments.$inferInsert>) {
    await this.db.update(schema.salesInvoiceAttachments).set(data).where(eq(schema.salesInvoiceAttachments.id, attachmentId));
  }

  async deleteInvoiceAttachmentsByIds(attachmentIds: string[]) {
    if (attachmentIds.length === 0) return;
    await this.db.delete(schema.salesInvoiceAttachments).where(inJsonList(schema.salesInvoiceAttachments.id, attachmentIds));
  }

  async deleteInvoiceAttachments(salesInvoiceId: string) {
    await this.db
      .delete(schema.salesInvoiceAttachments)
      .where(eq(schema.salesInvoiceAttachments.salesInvoiceId, salesInvoiceId));
  }

  async insertHistoryLog(data: typeof schema.salesInvoiceHistoryLogs.$inferInsert) {
    await this.db.insert(schema.salesInvoiceHistoryLogs).values(data);
  }

  async deleteInvoice(id: string) {
    await this.db.delete(schema.salesInvoices).where(eq(schema.salesInvoices.id, id));
  }

  async findInvoiceWithPartner(id: string) {
    return await this.db
      .select({
        salesInvoices: schema.salesInvoices,
        partners: schema.partners,
        users: schema.users,
        departmentName: schema.departments.name,
      })
      .from(schema.salesInvoices)
      .leftJoin(schema.partners, eq(schema.salesInvoices.partnerId, schema.partners.id))
      .leftJoin(
        schema.users,
        eq(schema.salesInvoices.salesPersonEmployeeNumber, schema.users.employeeNumber),
      )
      .leftJoin(schema.userRoles, eq(schema.users.id, schema.userRoles.userId))
      .leftJoin(
        schema.departments,
        eq(schema.userRoles.departmentSurrogateId, schema.departments.surrogateId),
      )
      .where(eq(schema.salesInvoices.id, id))
      .limit(1);
  }

  async findTaxCategoryRates(): Promise<Map<string, number>> {
    return findTaxCategoryRates(this.db);
  }

  async findUnitNames(): Promise<Map<string, string>> {
    return findUnitNames(this.db);
  }

  // Item8: 品目連動仕訳(platform/journal/build-journal-lines.ts)の科目解決用。
  // 品目マスタに存在しないitemId(DIRECT入力等)はマップに含まれない(呼び出し元でnull扱いにする)
  async findItemAccountCodes(itemIds: string[]): Promise<Map<string, string | null>> {
    return findItemAccountCodes(this.db, itemIds);
  }

  // 受注ヘッダー取得(標準基準/出荷基準の残数量判定、isPrepaid判定に使う)
  async findSalesOrderById(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrders)
      .where(eq(schema.salesOrders.id, id))
      .limit(1);
    return res[0] || null;
  }

  async findSalesOrderItems(salesOrderId: string) {
    return await this.db
      .select()
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.salesOrderId, salesOrderId))
      .orderBy(asc(schema.salesOrderItems.sortOrder));
  }

  // TSK-016: CSV の取込で、明細・伝票をまとめて読む(IN 句は80件ずつ)
  async findSalesOrderItemsByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) => this.db.select().from(schema.salesOrderItems).where(inArray(schema.salesOrderItems.id, chunk)));
  }

  async findSalesOrdersByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) => this.db.select().from(schema.salesOrders).where(inArray(schema.salesOrders.id, chunk)));
  }

  async findSalesOrderItemById(id: string) {
    const res = await this.db
      .select()
      .from(schema.salesOrderItems)
      .where(eq(schema.salesOrderItems.id, id))
      .limit(1);
    return res[0] || null;
  }

  // Item7と同じ方針(item_shipment_items×item_shipment_headers)。承認済み出庫実績のみ集計
  async getShippedQuantitiesByOrderItemIds(
    orderItemIds: string[],
  ): Promise<Array<{ salesOrderItemId: string | null; shippedQuantity: number }>> {
    if (orderItemIds.length === 0) return [];
    const rows = await this.db
      .select({
        salesOrderItemId: schema.itemShipmentItems.salesOrderItemId,
        shippedQuantity: sum(schema.itemShipmentItems.shippedQuantity),
      })
      .from(schema.itemShipmentItems)
      .innerJoin(
        schema.itemShipmentHeaders,
        eq(schema.itemShipmentHeaders.id, schema.itemShipmentItems.shipmentHeaderId),
      )
      .where(
        and(
          inJsonList(schema.itemShipmentItems.salesOrderItemId, orderItemIds),
          eq(schema.itemShipmentHeaders.status, "APPROVED"),
        ),
      )
      .groupBy(schema.itemShipmentItems.salesOrderItemId);
    return rows.map((r) => ({
      salesOrderItemId: r.salesOrderItemId,
      shippedQuantity: roundQuantity(r.shippedQuantity),
    }));
  }

  // Item8: 受注明細に対して既に売上計上済み(APPROVED)の数量。SALEは加算、RETURNは減算し、
  // DISCOUNT/CORRECTIONは数量を持たない前提のため対象外(sourceOrderItemIdが付与されないはず)
  // BUG-141: excludeInvoiceIds の売上(自分自身・CSVで上書きする売上)の数量は数えない。
  // 除外は読んだ後に行う(IN 句のバインド変数の上限を超えないように。売上番号ごとに集計する)
  async getInvoicedQuantitiesByOrderItemIds(
    orderItemIds: string[],
    excludeInvoiceIds: readonly string[] = [],
  ): Promise<Map<string, number>> {
    if (orderItemIds.length === 0) return new Map();
    const excluded = new Set(excludeInvoiceIds);
    const rows = await fetchInChunks(orderItemIds, (chunk) =>
      this.db
        .select({
          sourceOrderItemId: schema.salesInvoiceItems.sourceOrderItemId,
          salesInvoiceId: schema.salesInvoiceItems.salesInvoiceId,
          documentType: schema.salesInvoices.documentType,
          quantity: sum(schema.salesInvoiceItems.quantity),
        })
        .from(schema.salesInvoiceItems)
        .innerJoin(
          schema.salesInvoices,
          eq(schema.salesInvoices.id, schema.salesInvoiceItems.salesInvoiceId),
        )
        .where(
          and(
            inArray(schema.salesInvoiceItems.sourceOrderItemId, chunk),
            eq(schema.salesInvoices.status, "APPROVED"),
          ),
        )
        .groupBy(
          schema.salesInvoiceItems.sourceOrderItemId,
          schema.salesInvoiceItems.salesInvoiceId,
          schema.salesInvoices.documentType,
        ),
    );

    const result = new Map<string, number>();
    for (const row of rows) {
      if (!row.sourceOrderItemId || excluded.has(row.salesInvoiceId)) continue;
      const qty = Number(row.quantity || 0);
      const signedQty = row.documentType === "RETURN" ? -qty : qty;
      // TSK-015: 合計は小数3桁に丸める
      result.set(
        row.sourceOrderItemId,
        roundQuantity((result.get(row.sourceOrderItemId) || 0) + signedQty),
      );
    }
    return result;
  }

  async findAttachmentByIdAndInvoiceId(attachmentId: string, salesInvoiceId: string) {
    const res = await this.db
      .select()
      .from(schema.salesInvoiceAttachments)
      .where(
        and(
          eq(schema.salesInvoiceAttachments.id, attachmentId),
          eq(schema.salesInvoiceAttachments.salesInvoiceId, salesInvoiceId),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  // K-4-1: quote.repository.tsの同名メソッドと同型(OTPダウンロード・メール送信用)
  async findMailTemplate(id: string) {
    return findMailTemplate(this.db, id);
  }

  async findApprovedInvoicesByIds(ids: string[]) {
    return await this.db
      .select()
      .from(schema.salesInvoices)
      .where(
        and(
          inJsonList(schema.salesInvoices.id, ids),
          eq(schema.salesInvoices.status, "APPROVED"),
        ),
      );
  }

  async findLatestPdfAttachment(salesInvoiceId: string) {
    const res = await this.db
      .select()
      .from(schema.salesInvoiceAttachments)
      .where(
        and(
          eq(schema.salesInvoiceAttachments.salesInvoiceId, salesInvoiceId),
          eq(schema.salesInvoiceAttachments.fileType, "PDF"),
        ),
      )
      .orderBy(desc(schema.salesInvoiceAttachments.uploadedAt))
      .limit(1);
    return res[0] || null;
  }

  // V-5: 売上関連書類は内訳(SALE/RETURN/DISCOUNT/CORRECTION)ごとに送る担当者が異なる
  async findActiveContactsByPartnerId(partnerId: string, invoiceDocumentType: string) {
    return findActiveContactsByPartnerId(
      this.db,
      partnerId,
      salesInvoiceContactDocumentType(invoiceDocumentType),
    );
  }

  // Item8 Phase4(billing): 請求作成時、対象のsales_invoicesをまとめてBILLEDへ更新する
  async markInvoicesAsBilled(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .update(schema.salesInvoices)
      .set({ billingStatus: "BILLED" })
      .where(inJsonList(schema.salesInvoices.id, ids));
  }

  // 請求作成時の二重請求防止: 「未請求(UNBILLED)のものだけ」を原子的にBILLEDへ更新し、更新できたidを返す。
  // 事前チェック(読み取り)と更新の間に別リクエストが同じ売上を請求済みにしていた場合、
  // その売上はここで更新されず戻り値に含まれないため、呼び出し側で不足を検知して失敗させられる
  // BUG-156: IN 句は80件ずつに分け、1回の batch で実行する(件数が多くても D1 のバインド変数の上限に当たらない)
  async claimUnbilledInvoices(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const statements: BatchItem<"sqlite">[] = [];
    for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
      statements.push(
        this.db
          .update(schema.salesInvoices)
          .set({ billingStatus: "BILLED" })
          .where(
            and(
              inArray(schema.salesInvoices.id, unique.slice(i, i + IN_CHUNK_SIZE)),
              eq(schema.salesInvoices.billingStatus, "UNBILLED"),
            ),
          )
          .returning({ id: schema.salesInvoices.id }),
      );
    }
    const results = await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    return results.flatMap((rows) => (rows as { id: string }[]).map((row) => row.id));
  }

  // 追加要望: 請求の削除時、紐づいていた売上を未請求(UNBILLED)へ戻し、再度請求対象にできるようにする
  // BUG-156: IN 句は80件ずつに分け、1回の batch で実行する(claimUnbilledInvoices と同じ)
  async markInvoicesAsUnbilled(ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const statements: BatchItem<"sqlite">[] = [];
    for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
      statements.push(
        this.db
          .update(schema.salesInvoices)
          .set({ billingStatus: "UNBILLED" })
          .where(inArray(schema.salesInvoices.id, unique.slice(i, i + IN_CHUNK_SIZE))),
      );
    }
    await this.db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  }

}
