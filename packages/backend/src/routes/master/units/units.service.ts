import type { UnitsRepository } from "./units.repository";
import type { CreateUnitInput, UpdateUnitInput, UnitRecordRow, UnitPageRow } from "./units.schema";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import {
  BadRequestError,
  NotFoundError,
  isForeignKeyConstraintError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineUnitInitialStatus } from "../../../workflow-engine/settings";
import { SortQuery } from "../../../platform/http/sort";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";
import {
  collectCsvOverwriteErrors,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";

const RESOURCE_KEY = "master_units";

const UNIT_CSV_STATUSES = ["active", "temporary", "suspended"];

/**
 * service が使うリポジトリの形(組み立てはルーターで行う)。テストでは、必要なメソッドだけを持つ偽物を渡せる。
 * 注意: 書き込みをまとめる recordWritesForBatch には this.scope.db を渡す(repo.db は読まない)。
 */
export type UnitsServiceRepository = Pick<
  UnitsRepository,
  | "getAllUnits"
  | "getUnitsPage"
  | "countUnits"
  | "findUnitByCode"
  | "createUnit"
  | "updateStatus"
  | "updateUnit"
  | "deleteUnit"
  | "findExistingCodes"
  | "findExistingStatusByCodes"
  | "upsertUnitFromCsv"
>;

export class UnitsService {
  // scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(19-07 案B・19-08 案C。段階D で全 service を統一)
  constructor(
    private readonly repo: UnitsServiceRepository,
    private readonly scope: RequestScope,
  ) {}

  async getAllUnits(status?: string, sort?: SortQuery): Promise<UnitRecordRow[]> {
    return await this.repo.getAllUnits(status, sort);
  }

  async getUnitsPage(params: PaginationParams, status?: string, sort?: SortQuery): Promise<UnitPageRow> {
    const [data, total] = await Promise.all([
      this.repo.getUnitsPage(params, status, sort),
      this.repo.countUnits(status),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerUnit(input: CreateUnitInput) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    // Item5: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で強制する
    const status = await determineUnitInitialStatus(this.scope.env.COMPANY_SETTINGS);

    try {
      await this.repo.createUnit(input, opId, now, status);
    } catch (err) {
      throw new BadRequestError("重複した単位コード、または不正な入力です");
    }

    this.scope.recordAudit("CREATE_UNIT", RESOURCE_KEY, input.code, null, {
      code: input.code,
      name: input.name,
      status,
    });

    return { status };
  }

  async suspendUnit(code: string) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const oldSnapshot = await this.repo.findUnitByCode(code);
    if (!oldSnapshot) {
      throw new NotFoundError("対象の単位が見つかりません");
    }

    await this.repo.updateStatus(code, "suspended", opId, now);

    this.scope.recordAudit("SUSPEND_UNIT", RESOURCE_KEY, code, oldSnapshot, {
      code,
      status: "suspended",
    });
  }

  async updateUnit(code: string, input: UpdateUnitInput) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const oldSnapshot = await this.repo.findUnitByCode(code);
    if (!oldSnapshot) {
      throw new NotFoundError("対象の単位が見つかりません");
    }

    await this.repo.updateUnit(code, input, opId, now);

    this.scope.recordAudit("UPDATE_UNIT", RESOURCE_KEY, code, oldSnapshot, {
      code: code,
      name: input.name,
    });
  }

  async deleteUnit(code: string) {
    const oldSnapshot = await this.repo.findUnitByCode(code);

    if (!oldSnapshot) {
      throw new NotFoundError("削除対象の単位が見つかりません");
    }

    // Item5: partners.purge()と同じ制約。無効化(suspended)済みのデータのみ物理削除できる
    // (仮登録/承認待ち・利用中のデータをうっかり削除できてしまう事故を防ぐ)
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の単位のみ物理削除できます",
      );
    }

    try {
      await this.repo.deleteUnit(code);
    } catch (err) {
      if (isForeignKeyConstraintError(err)) {
        throw new BadRequestError(
          "この単位は、すでに品目マスタ等で参照されているため削除できません",
        );
      }
      throw err;
    }

    this.scope.recordAudit("DELETE_UNIT", RESOURCE_KEY, code, oldSnapshot, null);
  }

  async exportCsv() {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.getAllUnits(undefined, {}, LIST_CSV_FETCH_LIMIT));
    const headers = ["code", "name"];

    const rows = data.map((u: UnitRecordRow) => {
      const codeVal = u.code ? String(u.code).toUpperCase().trim() : "";
      const nameVal = u.name ? String(u.name).trim() : "";
      return [csvField(codeVal), csvField(nameVal)].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  /** 承認機能が有効か(有効な間の CSV 取込は、状態を仮登録で書く。完了メッセージも変わる) */
  async isApprovalImportEnabled(): Promise<boolean> {
    return (await determineUnitInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
  }

  async importCsv() {
    // TSK-023: 承認機能が有効な間は、状態を仮登録で書く(CSV の状態列は無視する)。
    // 既存の行は、仮登録のままで承認申請中でない行だけ上書きできる(それ以外は行ごとの誤りにして何も書かない)
    const approvalOn = await this.isApprovalImportEnabled();
    const operatorId = await this.scope.operatorId();
    const now = new Date();

    const formData = await this.scope.readFormData();
    const file = formData.get("file") as File | null;
    if (!file) {
      throw new BadRequestError("ファイルがありません");
    }

    const text = await file.text();

    const allLines = parseCsv(text);
    if (allLines.length <= 1) {
      return 0;
    }

    const headers = allLines[0].map((h) => h.toLowerCase().trim());
    const idxCode = headers.findIndex((h) => h === "code");
    const idxName = headers.findIndex((h) => h === "name");
    // status 列は任意(他のマスタの CSV と同じ)。空欄・列なしの場合は、新規は画面の登録と同じく
    // 承認機能の有効/無効で決め(無効なら有効)、既存は今の状態のままにする
    const idxStatus = headers.findIndex((h) => h === "status");

    if (idxCode === -1 || idxName === -1) {
      throw new BadRequestError(
        "CSVのヘッダーに 'code' または 'name' が見つかりません",
      );
    }

    const parsedRows = [];
    const allCodes: string[] = [];

    // BUG-039 と同じ方針: 1行でも不正なら何も書き込まない(行番号はファイル上の行)
    const statusErrors: string[] = [];
    for (const [i, cols] of allLines.slice(1).entries()) {
      if (cols.length <= idxCode || !cols[idxCode]) continue;

      const code = cols[idxCode].trim().toUpperCase();
      const name = cols[idxName] ? cols[idxName].trim() : "";

      if (!code || code === "CODE" || !name) continue;

      const parsedStatus = readCsvStatus(idxStatus === -1 ? null : cols[idxStatus], UNIT_CSV_STATUSES);
      if (!parsedStatus) {
        statusErrors.push(csvStatusErrorMessage(i + 2, UNIT_CSV_STATUSES));
        continue;
      }

      parsedRows.push({ code, name, status: parsedStatus.status, rowNo: i + 2 });
      allCodes.push(code);
    }
    if (statusErrors.length > 0) throw new BadRequestError(statusErrors.join("\n"));

    if (parsedRows.length === 0) {
      return 0;
    }

    let existingCodeSet: Set<string>;
    if (approvalOn) {
      // 承認機能が有効: 既存の状態を1回の事前読み込みで取り、上書きできない行を確かめてから書く(1件も書かない)
      const existingStatusByCode = await this.repo.findExistingStatusByCodes(allCodes);
      existingCodeSet = new Set(existingStatusByCode.keys());
      const pendingCodes = await findPendingApprovalTargetIds(this.scope.db, "master_units", [...existingCodeSet]);
      const approvedCodes = await findApprovalHistoryBlockedTargetIds(this.scope.db, "master_units", [...existingCodeSet]);
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: parsedRows.map((r) => ({ rowNo: r.rowNo, key: r.code })),
        existingStatusByKey: existingStatusByCode,
        overwritableStatuses: ["temporary"],
        pendingKeys: pendingCodes,
approvedHistoryKeys: approvedCodes,
        label: "単位コード",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    } else {
      existingCodeSet = await this.repo.findExistingCodes(allCodes);
    }
    const initialStatus = await determineUnitInitialStatus(this.scope.env.COMPANY_SETTINGS);
    let successCount = 0;

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const row of parsedRows) {
      const isExisting = existingCodeSet.has(row.code);
      await tx.repo.upsertUnitFromCsv(
        {
          code: row.code,
          name: row.name,
          status: approvalOn ? "temporary" : (row.status ?? (isExisting ? null : initialStatus)),
        },
        isExisting,
        operatorId,
        now,
      );
      successCount++;
    }
    await tx.commit();

    try {
      this.scope.recordAudit("IMPORT_UNITS_CSV", RESOURCE_KEY, `BULK_${successCount}`, null, {
        count: successCount,
      });
    } catch (e) {}

    return successCount;
  }
}
