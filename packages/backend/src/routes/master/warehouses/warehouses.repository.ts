import { drizzle } from "drizzle-orm/d1";
import { eq, and, count, ne, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { DIRECT_SHIPMENT_WAREHOUSE_TYPE } from "../../../platform/inventory/direct-shipment-warehouse";
import * as schema from "../../../db/schema";
import { WarehouseUpsertInput } from "./warehouses.schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { inJsonList } from "../../../platform/repository/in-json-list";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { PaginationParams, toOffset } from "../../../platform/http/pagination";
import { buildOrderBy, SortQuery } from "../../../platform/http/sort";
import { containsText } from "../../../platform/repository/text-search";
import { assertWarehouseIdNotUsedByPartner, assertWarehouseIdNotUsedByKnownPartner, syncWarehousePartner } from "../../../platform/partners/warehouse-partner";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import {
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import type { AppContext } from "../../../platform/http/app-context";
import { LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";

type WarehouseSearchParams = { id?: string; name?: string; status?: string; includeDirect?: string };

// CSV 取込の1行(service が組み立てる。status は service が必ず文字列を入れる)
export type WarehouseCsvRow = {
  id: string;
  name: string;
  postalCode: string | null;
  address: string | null;
  phoneNumber: string | null;
  faxNumber: string | null;
  email: string | null;
  businessStartTime: string | null;
  businessEndTime: string | null;
  storageRestrictions: string | null;
  warehouseType: string | null;
  status: string;
  memo: string | null;
};

// ヘッダクリックソート(追加要望D)の許可カラム
const WAREHOUSES_SORT_COLUMNS = {
  id: schema.warehouses.id,
  name: schema.warehouses.name,
  status: schema.warehouses.status,
};

export class WarehousesRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  async getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db, "SYSTEM_USER");
  }

  private buildConditions(searchParams: WarehouseSearchParams) {
    const conditions = [];
    if (searchParams.id)
      conditions.push(containsText(schema.warehouses.id, searchParams.id));
    if (searchParams.name)
      conditions.push(containsText(schema.warehouses.name, searchParams.name));
    if (searchParams.status && searchParams.status !== "all")
      conditions.push(eq(schema.warehouses.status, searchParams.status));
    // REQ-005: 直送用の倉庫は、入出庫・在庫照会・指示などの倉庫の選択肢に出さない
    if (searchParams.includeDirect !== "true")
      conditions.push(ne(schema.warehouses.warehouseType, DIRECT_SHIPMENT_WAREHOUSE_TYPE));
    return conditions;
  }

  private async attachRelations(rawWarehouses: Array<typeof schema.warehouses.$inferSelect>) {
    // BUG-161: 倉庫ごとに稼働曜日・添付を1回ずつ読むと件数に比例して問い合わせが増えるため、
    // 一覧の倉庫分をまとめて読み、倉庫IDごとに振り分ける(読めなかった場合は従来どおり空配列)
    const ids = rawWarehouses.map((w) => w.id);
    const daysByWarehouseId = new Map<string, typeof schema.warehouseAvailableDays.$inferSelect[]>();
    const attsByWarehouseId = new Map<string, typeof schema.warehouseAttachments.$inferSelect[]>();
    if (ids.length > 0) {
      const [dayRows, attRows] = await Promise.all([
        this.db
          .select()
          .from(schema.warehouseAvailableDays)
          .where(inJsonList(schema.warehouseAvailableDays.warehouseId, ids))
          .catch(() => []),
        this.db
          .select()
          .from(schema.warehouseAttachments)
          .where(inJsonList(schema.warehouseAttachments.warehouseId, ids))
          .catch(() => []),
      ]);
      for (const row of dayRows) {
        const list = daysByWarehouseId.get(row.warehouseId) ?? [];
        list.push(row);
        daysByWarehouseId.set(row.warehouseId, list);
      }
      for (const row of attRows) {
        const list = attsByWarehouseId.get(row.warehouseId) ?? [];
        list.push(row);
        attsByWarehouseId.set(row.warehouseId, list);
      }
    }
    return rawWarehouses.map((w) => ({
      ...w,
      availableDays: daysByWarehouseId.get(w.id) ?? [],
      attachments: attsByWarehouseId.get(w.id) ?? [],
    }));
  }

  // 一覧取得
  async findWarehouses(searchParams: WarehouseSearchParams, sort: SortQuery = {}) {
    const orderBy = buildOrderBy(sort, WAREHOUSES_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.warehouses)
      .where(combineConditions(this.buildConditions(searchParams)));
    const rawWarehouses = await (orderBy ? base.orderBy(...orderBy) : base);

    return await this.attachRelations(rawWarehouses);
  }

  async findWarehousesPage(
    searchParams: WarehouseSearchParams,
    params: PaginationParams,
    sort: SortQuery = {},
  ) {
    const orderBy = buildOrderBy(sort, WAREHOUSES_SORT_COLUMNS);
    const base = this.db
      .select()
      .from(schema.warehouses)
      .where(combineConditions(this.buildConditions(searchParams)));
    const query = orderBy ? base.orderBy(...orderBy) : base;
    const rawWarehouses = await query.limit(params.limit).offset(toOffset(params));

    return await this.attachRelations(rawWarehouses);
  }

  async countWarehouses(searchParams: WarehouseSearchParams): Promise<number> {
    const result = await this.db
      .select({ value: count() })
      .from(schema.warehouses)
      .where(combineConditions(this.buildConditions(searchParams)));
    return result[0]?.value || 0;
  }

  static fromDb(db: ReturnType<typeof drizzle<typeof schema>>): WarehousesRepository {
    const repo = Object.create(WarehousesRepository.prototype) as WarehousesRepository;
    repo.db = db;
    return repo;
  }

  async updateStatus(
    id: string,
    status: string,
    opId: string,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(schema.warehouses)
      .set({ status, updatedBy: opId, updatedAt: now })
      .where(eq(schema.warehouses.id, id));
    // REQ-006: 倉庫の取引先の状態も合わせる(状態以外は今の倉庫マスタのまま)
    const current = await this.findById(id);
    if (current) await syncWarehousePartner(this.db, id, opId, now, { ...current, status });
  }

  // IDで1件取得
  async findById(id: string) {
    const res = await this.db
      .select()
      .from(schema.warehouses)
      .where(eq(schema.warehouses.id, id))
      .limit(1);
    return res[0] || null;
  }

  // 添付ファイル一覧取得
  async findAttachmentsByWarehouseId(warehouseId: string) {
    return await this.db
      .select()
      .from(schema.warehouseAttachments)
      .where(eq(schema.warehouseAttachments.warehouseId, warehouseId));
  }

  // 指定した倉庫に属する添付ファイルを1件取得(他倉庫のファイルは取得できない)
  async findAttachmentByIdAndWarehouseId(
    attachmentId: string,
    warehouseId: string,
  ) {
    const res = await this.db
      .select()
      .from(schema.warehouseAttachments)
      .where(
        and(
          eq(schema.warehouseAttachments.id, attachmentId),
          eq(schema.warehouseAttachments.warehouseId, warehouseId),
        ),
      )
      .limit(1);
    return res[0] || null;
  }

  // 個別登録
  // マスタコード自動採番: 呼び出し元(WarehousesService.registerWarehouse)がidを解決済みの前提のため、
  // ここではidをstring必須として受ける
  async createWarehouse(data: WarehouseUpsertInput & { id: string }, operatorId: string) {
    const now = new Date();
    const warehouseInsert = {
      id: data.id,
      name: data.name,
      postalCode: data.postalCode || null,
      address: data.address || null,
      phoneNumber: data.phoneNumber || null,
      faxNumber: data.faxNumber || null,
      email: data.email || null,
      businessStartTime: data.businessStartTime || null,
      businessEndTime: data.businessEndTime || null,
      storageRestrictions: data.storageRestrictions || null,
      warehouseType: data.warehouseType || "INTERNAL",
      status: data.status || "temporary",
      memo: data.memo || null,
      createdBy: operatorId,
      createdAt: now,
      updatedBy: operatorId,
      updatedAt: now,
    };

    // REQ-006: 倉庫コードと同じ番号の普通の取引先があれば登録しない(倉庫の取引先に同じ番号を使うため)
    await assertWarehouseIdNotUsedByPartner(this.db, data.id);
    const batchQueries: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
      this.db.insert(schema.warehouses).values(warehouseInsert),
    ];

    if (data.availableDays && Array.isArray(data.availableDays)) {
      data.availableDays.forEach((day, index) => {
        const dayInsert = {
          id: `${data.id}_DAY_${Date.now()}_${index}`,
          warehouseId: data.id,
          availabledayOfWeek:
            day.availabledayOfWeek || day.availableDayOfWeek || "MON",
          timeSlotMemo: day.timeSlotMemo || null,
          createdBy: operatorId,
          createdAt: now,
          updatedBy: operatorId,
          updatedAt: now,
        };
        batchQueries.push(
          this.db.insert(schema.warehouseAvailableDays).values(dayInsert),
        );
      });
    }

    await this.db.batch(batchQueries);
    // REQ-006: 倉庫の取引先を作る
    await syncWarehousePartner(this.db, data.id, operatorId, now, warehouseInsert);

    if (data.attachments && Array.isArray(data.attachments)) {
      for (const att of data.attachments) {
        await this.db.insert(schema.warehouseAttachments).values({
          id:
            att.id ||
            `ATT-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          warehouseId: data.id,
          fileName: att.fileName,
          storageType: att.storageType || "R2",
          attachmentR2Path: att.attachmentR2Path || null,
          externalUrl: att.externalUrl || null,
          fileType: att.fileType || "OTHER",
          uploadedById: operatorId,
          uploadedAt: now,
        });
      }
    }
  }

  // 個別更新
  async updateWarehouse(
    id: string,
    data: WarehouseUpsertInput,
    operatorId: string,
  ) {
    const now = new Date();
    const warehouseUpdate = {
      name: data.name,
      postalCode: data.postalCode || null,
      address: data.address || null,
      phoneNumber: data.phoneNumber || null,
      faxNumber: data.faxNumber || null,
      email: data.email || null,
      businessStartTime: data.businessStartTime || null,
      businessEndTime: data.businessEndTime || null,
      storageRestrictions: data.storageRestrictions || null,
      warehouseType: data.warehouseType || "INTERNAL",
      status: data.status || "temporary",
      memo: data.memo || null,
      updatedBy: operatorId,
      updatedAt: now,
    };

    const batchQueries: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
      this.db
        .update(schema.warehouses)
        .set(warehouseUpdate)
        .where(eq(schema.warehouses.id, id)),
      this.db
        .delete(schema.warehouseAvailableDays)
        .where(eq(schema.warehouseAvailableDays.warehouseId, id)),
    ];

    if (data.availableDays && Array.isArray(data.availableDays)) {
      data.availableDays.forEach((day, index) => {
        const dayInsert = {
          id: `${id}_DAY_${Date.now()}_${index}`,
          warehouseId: id,
          availabledayOfWeek:
            day.availabledayOfWeek || day.availableDayOfWeek || "MON",
          timeSlotMemo: day.timeSlotMemo || null,
          createdBy: operatorId,
          createdAt: now,
          updatedBy: operatorId,
          updatedAt: now,
        };
        batchQueries.push(
          this.db.insert(schema.warehouseAvailableDays).values(dayInsert),
        );
      });
    }

    await this.db.batch(batchQueries);
    // REQ-006: 倉庫の取引先の名前・住所・状態を合わせる
    await syncWarehousePartner(this.db, id, operatorId, now, warehouseUpdate);

    // 添付ファイルの洗い替え
    await this.db
      .delete(schema.warehouseAttachments)
      .where(eq(schema.warehouseAttachments.warehouseId, id));

    if (data.attachments && Array.isArray(data.attachments)) {
      for (const att of data.attachments) {
        await this.db.insert(schema.warehouseAttachments).values({
          id:
            att.id ||
            `ATT-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          warehouseId: id,
          fileName: att.fileName,
          storageType: att.storageType || "R2",
          attachmentR2Path: att.attachmentR2Path || null,
          externalUrl: att.externalUrl || null,
          fileType: att.fileType || "OTHER",
          uploadedById: operatorId,
          uploadedAt: now,
        });
      }
    }
  }

  // 削除
  async deleteWarehouse(id: string) {
    await this.db.batch([
      this.db
        .delete(schema.warehouseAvailableDays)
        .where(eq(schema.warehouseAvailableDays.warehouseId, id)),
      this.db
        .delete(schema.warehouseAttachments)
        .where(eq(schema.warehouseAttachments.warehouseId, id)),
      this.db.delete(schema.warehouses).where(eq(schema.warehouses.id, id)),
    ]);
    // REQ-006: 倉庫の取引先も消す(指示書などで使われていれば停止にする)
    await syncWarehousePartner(this.db, id, "SYSTEM", new Date(), null);
  }

  // CSV用データ取得(検索条件対応)
  async findAllForCsv(searchParams: WarehouseSearchParams) {
    return await this.db
      .select()
      .from(schema.warehouses)
      .where(combineConditions(this.buildConditions(searchParams))) // PERF-14: 上限+1 行まで取得(超えたら service で 400)
      .limit(LIST_CSV_FETCH_LIMIT);
  }

  // TSK-016: CSV の取込で、倉庫と同じ番号の取引先をまとめて読む(IN 句は80件ずつ)
  async findPartnersByIds(ids: string[]) {
    return fetchInChunks(ids, (chunk) => this.db.select().from(schema.partners).where(inArray(schema.partners.id, chunk)));
  }

  // TSK-023: CSV 取込(承認 ON)の事前確認。既存の倉庫の状態(id → status)を、IN 句を分けて読む
  async findStatusesByIds(ids: string[]): Promise<Map<string, string | null>> {
    const rows = await fetchInChunks(ids, (chunk) =>
      this.db
        .select({ id: schema.warehouses.id, status: schema.warehouses.status })
        .from(schema.warehouses)
        .where(inArray(schema.warehouses.id, chunk)),
    );
    return new Map(rows.map((r) => [r.id, r.status]));
  }

  // TSK-023: 承認申請中(PENDING)の倉庫の id を返す
  async findPendingApprovalIds(ids: string[]): Promise<Set<string>> {
    return await findPendingApprovalTargetIds(this.db, "master_warehouses", ids);
  }

  // TSK-023: 承認の履歴(承認済み・変更/停止/削除の申請)がある倉庫の id を返す
  async findApprovalHistoryIds(ids: string[]): Promise<Set<string>> {
    return await findApprovalHistoryBlockedTargetIds(this.db, "master_warehouses", ids);
  }

  // 一括Upsert（CSV）
  // TSK-016: options.knownPartner(倉庫と同じ番号の取引先。まとめて読んだもの。無ければ null)を渡すと、取引先を DB から読まない。
  // options.skipPartnerSync は、倉庫の取引先を合わせる処理を呼び出し元が後で行う時(直送の倉庫の取引先を消す時。消せなければ停止にするため、batch に入れられない)
  async upsertWarehouseFromCsv(
    row: WarehouseCsvRow,
    operatorId: string,
    options?: { knownPartner?: { type: string | null; name: string } | null; skipPartnerSync?: boolean },
  ) {
    const now = new Date();
    // REQ-006: 倉庫コードと同じ番号の普通の取引先があれば取り込まない
    if (options?.knownPartner !== undefined) assertWarehouseIdNotUsedByKnownPartner(row.id, options.knownPartner);
    else await assertWarehouseIdNotUsedByPartner(this.db, row.id);
    await this.db
      .insert(schema.warehouses)
      .values({
        id: row.id,
        name: row.name,
        postalCode: row.postalCode,
        address: row.address,
        phoneNumber: row.phoneNumber,
        faxNumber: row.faxNumber,
        email: row.email || null,
        businessStartTime: row.businessStartTime,
        businessEndTime: row.businessEndTime,
        storageRestrictions: row.storageRestrictions,
        warehouseType: row.warehouseType || "INTERNAL",
        status: row.status,
        memo: row.memo,
        createdBy: operatorId,
        createdAt: now,
        updatedBy: operatorId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.warehouses.id,
        set: {
          name: row.name,
          postalCode: row.postalCode,
          address: row.address,
          phoneNumber: row.phoneNumber,
          faxNumber: row.faxNumber,
          email: row.email || null,
          businessStartTime: row.businessStartTime,
          businessEndTime: row.businessEndTime,
          storageRestrictions: row.storageRestrictions,
          warehouseType: row.warehouseType || "INTERNAL",
          status: row.status,
          memo: row.memo,
          updatedBy: operatorId,
          updatedAt: now,
        },
      });
    // REQ-006: 倉庫の取引先を作る・合わせる
    if (options?.skipPartnerSync) return;
    await syncWarehousePartner(
      this.db,
      row.id,
      operatorId,
      now,
      {
        name: row.name,
        postalCode: row.postalCode,
        address: row.address,
        phoneNumber: row.phoneNumber,
        faxNumber: row.faxNumber,
        status: row.status || "temporary",
        warehouseType: row.warehouseType || "INTERNAL",
      },
      options?.knownPartner,
    );
  }
}
