import { ProjectsRepository } from "./projects.repository";
import type { ProjectListQuery as GetProjectsQuery, RegisterProjectInput, UpdateProjectInput } from "./projects.schema";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { SortQuery } from "../../../platform/http/sort";
import { generateUniqueMasterCode } from "../../../platform/id/resolve-master-id";
import { determineProjectInitialStatus } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "master_projects";

// プロジェクトの CSV の status 列で受け付ける値(CSV の出力には suspended の行もあるため、更新の API と違い3つ)
const PROJECT_CSV_STATUSES = ["active", "temporary", "suspended"] as const;

// J-2-e(2026-09-13ユーザー確認済み): プロジェクトマスタ。
// BUG-097: 会社設定の承認(is_project_approval_enabled)が ON の時は、単位マスタと同じく新規登録を仮登録(temporary)で保存し、
// 承認で有効にする。OFF の間は今まで通り、新規登録は有効(active)として即時反映する
export class ProjectsService {
  // repo・scope はルーターから、コンストラクタで受け取る(段階D)
  constructor(
    private readonly repo: ProjectsRepository,
    private readonly scope: RequestScope,
  ) {}

  async getProjects(query: GetProjectsQuery, sort?: SortQuery) {
    return await this.repo.findMany(query, sort);
  }

  async getProjectsPage(query: GetProjectsQuery, params: PaginationParams, sort?: SortQuery) {
    const [data, total] = await Promise.all([
      this.repo.findManyPage(query, params, sort),
      this.repo.countMany(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerProject(input: RegisterProjectInput) {
    const now = new Date();
    const operatorId = await this.scope.operatorId();

    // マスタコード自動採番: コード未入力時のみmaster_code_formatsの設定に基づき自動採番する。
    // 手入力されたコードが重複していた場合は明示的なエラーで弾く(partners.service.tsと同じ方針)
    const resolvedId =
      input.id?.trim() ||
      (await generateUniqueMasterCode(this.scope.env, "projects", (id) =>
        this.repo.findById(id).then((r) => !!r),
      ));

    const existing = await this.repo.findById(resolvedId);
    if (existing) {
      throw new BadRequestError("登録エラー: 指定されたPJコードは既に存在します");
    }

    // BUG-097: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で決める(単位マスタと同じ)
    const status = await determineProjectInitialStatus(this.scope.env.COMPANY_SETTINGS);

    await this.repo.insert({
      id: resolvedId,
      name: input.name,
      memo: input.memo || null,
      startDate: input.startDate ? new Date(input.startDate) : null,
      endDate: input.endDate ? new Date(input.endDate) : null,
      status,
      createdBy: operatorId,
      createdAt: now,
      updatedBy: operatorId,
      updatedAt: now,
    });

    this.scope.recordAudit("CREATE_PROJECT", RESOURCE_KEY, resolvedId, null, {
        id: resolvedId,
        name: input.name,
        memo: input.memo || null,
      });

    return { success: true, message: "プロジェクトを登録しました", id: resolvedId, status };
  }

  async updateProject(id: string, input: UpdateProjectInput) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象のプロジェクトが見つかりません");
    }

    await this.repo.update(id, {
      name: input.name,
      memo: input.memo || null,
      startDate: input.startDate ? new Date(input.startDate) : null,
      endDate: input.endDate ? new Date(input.endDate) : null,
      ...(input.status ? { status: input.status } : {}),
      updatedBy: operatorId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("UPDATE_PROJECT", RESOURCE_KEY, id, oldSnapshot, {
        id,
        name: input.name,
        memo: input.memo || null,
      });

    return { success: true, message: "プロジェクト情報を更新しました" };
  }

  async suspendProject(id: string) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象のプロジェクトが見つかりません");
    }

    await this.repo.update(id, {
      status: "suspended",
      updatedBy: operatorId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("SUSPEND_PROJECT", RESOURCE_KEY, id, oldSnapshot, {
        id,
        status: "suspended",
      });

    return { success: true, message: "プロジェクトを無効化しました" };
  }

  async deleteProject(id: string) {
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("削除対象のプロジェクトが見つかりません");
    }

    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態のプロジェクトのみ物理削除できます",
      );
    }

    await this.repo.delete(id);

    this.scope.recordAudit("DELETE_PROJECT", RESOURCE_KEY, id, oldSnapshot, null);

    return { success: true, message: "プロジェクトを削除しました" };
  }

  async downloadCsv(query: GetProjectsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findMany(query, {}, LIST_CSV_FETCH_LIMIT));

    this.scope.recordAudit("EXPORT_PROJECTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
        recordCount: data.length,
      });

    const headers = ["id", "name", "status", "startDate", "endDate", "memo"];
    const rows = data.map((p) =>
      [
        csvField(`${p.id}`),
        csvField(p.name),
        csvField(`${p.status}`),
        csvField(`${p.startDate ? new Date(p.startDate).toISOString().split("T")[0] : ""}`),
        csvField(`${p.endDate ? new Date(p.endDate).toISOString().split("T")[0] : ""}`),
        csvField(p.memo || ""),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(fileText: string) {
    const now = new Date();
    const operatorId = await this.scope.operatorId();

    // TSK-023: 承認 ON の間は、取り込む行を仮登録(temporary)で書く。既存の行は、仮登録のままで申請中でない行だけ上書きできる
    const approvalOn = (await determineProjectInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const allRows = parseCsv(fileText);
    const header = allRows.length > 0 ? allRows[0].map((h) => h.trim()) : [];
    const idxId = header.indexOf("id");
    const idxName = header.indexOf("name");
    const idxStatus = header.indexOf("status");
    const idxStartDate = header.indexOf("startDate");
    const idxEndDate = header.indexOf("endDate");
    const idxMemo = header.indexOf("memo");

    const recordsToInsert = [];
    const keyRows: { rowNo: number; key: string }[] = [];
    // BUG-039 と同じ方針: 1行でも status が不正なら何も書き込まない(行番号はファイル上の行)。空欄は active(従来どおり)
    const statusErrors: string[] = [];
    for (const [i, cols] of allRows.slice(1).entries()) {
      const id = idxId !== -1 ? cols[idxId] : undefined;
      const name = idxName !== -1 ? cols[idxName] : undefined;
      if (!id || !name) continue;

      const rawStart = idxStartDate !== -1 ? cols[idxStartDate] : "";
      const rawEnd = idxEndDate !== -1 ? cols[idxEndDate] : "";

      const parsedStatus = readCsvStatus(idxStatus !== -1 ? cols[idxStatus] : null, PROJECT_CSV_STATUSES);
      if (!parsedStatus) {
        statusErrors.push(csvStatusErrorMessage(i + 2, PROJECT_CSV_STATUSES));
        continue;
      }

      recordsToInsert.push({
        id,
        name,
        memo: (idxMemo !== -1 ? cols[idxMemo] : null) || null,
        startDate: rawStart ? new Date(rawStart) : null,
        endDate: rawEnd ? new Date(rawEnd) : null,
        status: approvalOn ? "temporary" : (parsedStatus.status ?? "active"),
        opId: operatorId,
        now,
      });
      keyRows.push({ rowNo: i + 2, key: id });
    }
    if (statusErrors.length > 0) throw new BadRequestError(statusErrors.join("\n"));

    // TSK-023: 承認 ON の間は、既存の行のうち仮登録のままで申請中でないものだけ上書きできる。1行でも外れたら何も書かない
    if (approvalOn) {
      const existingStatusByKey = await this.repo.findStatusesByIds(keyRows.map((r) => r.key));
      const pendingKeys = await this.repo.findPendingApprovalIds(keyRows.map((r) => r.key));
      const approvedKeys = await this.repo.findApprovalHistoryIds(keyRows.map((r) => r.key));
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: keyRows,
        existingStatusByKey,
        overwritableStatuses: ["temporary"],
        pendingKeys,
        approvedHistoryKeys: approvedKeys,
        label: "プロジェクト",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }

    const successCount = await this.repo.bulkUpsert(recordsToInsert);

    this.scope.recordAudit("BULK_IMPORT_PROJECTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
        processedCount: successCount,
      });

    return {
      success: true,
      message: approvalOn
        ? csvApprovalImportMessage(successCount, "temporary")
        : `CSVから ${successCount} 件のプロジェクトデータを同期しました`,
    };
  }
}
