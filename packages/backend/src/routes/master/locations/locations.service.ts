import { LocationsRepository } from "./locations.repository";
import {
  GetLocationsQuery,
  RegisterLocationInput,
  UpdateLocationInput,
} from "./locations.schema";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineLocationInitialStatus } from "../../../workflow-engine/settings";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import type { RequestScope } from "../../../platform/http/request-scope";
import {
  collectCsvOverwriteErrors,
  csvApprovalImportMessage,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";

const RESOURCE_KEY = "master_locations";

// CSV の status 列で受け付ける値(units の UNIT_CSV_STATUSES・画面の選択肢・DB の status と同じ3つ)
const LOCATION_CSV_STATUSES = ["active", "temporary", "suspended"];

export class LocationsService {
  // scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(19-07 案B・19-08 案C。段階D で全 service を統一)
  constructor(
    private readonly repo: LocationsRepository,
    private readonly scope: RequestScope,
  ) {}

  async getLocations(query: GetLocationsQuery, sort?: SortQuery) {
    return await this.repo.findMany(query, sort);
  }

  async getByIds(ids: string[]) {
    return await this.repo.findByIds(ids);
  }

  async getLocationsPage(
    query: GetLocationsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findManyPage(query, params, sort),
      this.repo.countMany(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerLocation(input: RegisterLocationInput) {
    const now = new Date();
    const operatorId = await this.scope.operatorId();

    // Item5: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で強制する
    const status = await determineLocationInitialStatus(
      this.scope.env.COMPANY_SETTINGS,
    );

    await this.repo.insert({
      id: input.id,
      warehouseId: input.warehouseId,
      name: input.name,
      memo: input.memo || null,
      status,
      createdBy: operatorId,
      createdAt: now,
      updatedBy: operatorId,
      updatedAt: now,
    });

    this.scope.recordAudit("CREATE_LOCATION", RESOURCE_KEY, input.id, null, {
      id: input.id,
      warehouseId: input.warehouseId,
      name: input.name,
      memo: input.memo || null,
      status,
    });

    return { success: true, message: "ロケーションを登録しました", status };
  }

  async suspendLocation(id: string) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象のロケーションが見つかりません");
    }

    await this.repo.update(id, {
      status: "suspended",
      updatedBy: operatorId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("SUSPEND_LOCATION", RESOURCE_KEY, id, oldSnapshot, {
      id,
      status: "suspended",
    });

    return { success: true, message: "ロケーションを無効化しました" };
  }

  async updateLocation(id: string, input: UpdateLocationInput) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);

    await this.repo.update(id, {
      warehouseId: input.warehouseId,
      name: input.name,
      memo: input.memo || null,
      status: input.status,
      updatedBy: operatorId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("UPDATE_LOCATION", RESOURCE_KEY, id, oldSnapshot, {
      id,
      warehouseId: input.warehouseId,
      name: input.name,
      memo: input.memo || null,
      status: input.status,
    });

    return { success: true, message: "ロケーション情報を更新しました" };
  }

  async deleteLocation(id: string) {
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("削除対象のロケーションが見つかりません");
    }

    // Item5: partners.purge()と同じ制約。無効化(suspended)済みのデータのみ物理削除できる
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態のロケーションのみ物理削除できます",
      );
    }

    await this.repo.delete(id);

    this.scope.recordAudit("DELETE_LOCATION", RESOURCE_KEY, id, oldSnapshot, null);

    return { success: true, message: "ロケーションを削除しました" };
  }

  async downloadCsv(query: GetLocationsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findMany(query, {}, LIST_CSV_FETCH_LIMIT));

    this.scope.recordAudit("EXPORT_LOCATIONS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: data.length,
    });

    const headers = ["id", "warehouseId", "name", "status", "memo"];
    const rows = data.map((l) =>
      [
        csvField(`${l.id}`),
        csvField(`${l.warehouseId}`),
        csvField(l.name),
        csvField(`${l.status}`),
        csvField(l.memo || ""),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(fileText: string) {
    // TSK-023: 承認機能が有効な間は、状態を仮登録で書く(CSV の状態列は無視する)。
    // 既存のロケーションは、仮登録のままで承認申請中でない行だけ上書きできる(それ以外は行ごとの誤りにして何も書かない)
    const approvalOn = (await determineLocationInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const now = new Date();
    const operatorId = await this.scope.operatorId();

    const allRows = parseCsv(fileText);

    // warehouses.service.tsのbulkRegisterCsvと同じ方針(列名でインデックスを引く)。
    // status列が無い旧形式のCSVもそのままインポートできるよう、列自体が無い/空の場合は
    // "active"を補う(未指定のままだとDB既定値の"temporary"になり、一覧に出てこなくなるため)
    const header = allRows.length > 0 ? allRows[0].map((h) => h.trim()) : [];
    const idxId = header.indexOf("id");
    const idxWarehouseId = header.indexOf("warehouseId");
    const idxName = header.indexOf("name");
    const idxStatus = header.indexOf("status");
    const idxMemo = header.indexOf("memo");

    // BUG-039 と同じ方針: 全行を確かめてから書き込む(1行でも不正なら何も登録しない)
    const recordsToInsert = [];
    const errors: string[] = [];
    for (let i = 1; i < allRows.length; i++) {
      const cols = allRows[i];
      const id = idxId !== -1 ? cols[idxId] : undefined;
      const warehouseId = idxWarehouseId !== -1 ? cols[idxWarehouseId] : undefined;
      const name = idxName !== -1 ? cols[idxName] : undefined;

      if (!id || !warehouseId || !name) continue;

      // status は任意。空欄・列なしは "active"。3つ以外の値はその行の誤りとして報告する(大文字・前後の空白は受け付ける)
      const parsedStatus = readCsvStatus(idxStatus !== -1 ? cols[idxStatus] : null, LOCATION_CSV_STATUSES);
      if (!parsedStatus) {
        errors.push(csvStatusErrorMessage(i + 1, LOCATION_CSV_STATUSES));
        continue;
      }
      const status = approvalOn ? "temporary" : (parsedStatus.status ?? "active");

      recordsToInsert.push({
        id,
        warehouseId,
        name,
        memo: (idxMemo !== -1 ? cols[idxMemo] : null) || null,
        status,
        rowNo: i + 1,
        opId: operatorId,
        now,
      });
    }
    if (errors.length > 0) throw new BadRequestError(errors.join("\n"));

    if (approvalOn) {
      // 承認機能が有効: 既存のロケーションが上書きできるかを確かめる(1件も書かない)
      const ids = recordsToInsert.map((r) => r.id);
      const existingStatusByKey = await this.repo.findStatusByIds(ids);
      const pendingIds = await findPendingApprovalTargetIds(
        this.scope.db,
        "master_locations",
        ids.filter((id) => existingStatusByKey.has(id)),
      );
      const approvedIds = await findApprovalHistoryBlockedTargetIds(
        this.scope.db,
        "master_locations",
        ids.filter((id) => existingStatusByKey.has(id)),
      );
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: recordsToInsert.map((r) => ({ rowNo: r.rowNo, key: r.id })),
        existingStatusByKey,
        overwritableStatuses: ["temporary"],
        pendingKeys: pendingIds,
approvedHistoryKeys: approvedIds,
        label: "ロケーションID",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }

    const successCount = await this.repo.bulkUpsert(recordsToInsert);

    this.scope.recordAudit("BULK_IMPORT_LOCATIONS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: successCount,
    });

    return {
      success: true,
      message: approvalOn
        ? csvApprovalImportMessage(successCount, "temporary")
        : `CSVから ${successCount} 件のロケーションデータを同期しました`,
    };
  }
}
