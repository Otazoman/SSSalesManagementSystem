import { RolesRepository } from "./roles.repository";
import { writeAuditLogs } from "../../../platform/audit/audit-logger";
import { checkAuditLogEnabled } from "../../../platform/audit/audit-check";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { toCsvBytes, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { CreateRoleInput, UpdateRoleInput } from "./roles.schema";
import {
  BadRequestError,
  NotFoundError,
  isForeignKeyConstraintError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SortQuery } from "../../../platform/http/sort";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "admin_roles";

export class RolesService {
  private repo: RolesRepository;
  private scope: RequestScope;

  constructor(repo: RolesRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 1. 一覧取得
  async getAllRoles(sort?: SortQuery) {
    return await this.repo.findAll(sort);
  }

  async getRolesPage(params: PaginationParams, sort?: SortQuery) {
    const [data, total] = await Promise.all([
      this.repo.findPage(params, sort),
      this.repo.countAll(),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // 2. 新規作成
  async createRole(c: AppContext, input: CreateRoleInput) {
    const { id, name, description } = input;

    await this.repo.insertRole({
      id,
      name,
      description: description ?? null,
      createdAt: new Date(),
    });

    await logAuditEvent(c, "CREATE_ROLE", RESOURCE_KEY, id, null, {
      id,
      name,
      description: description ?? null,
    });

    return { success: true, message: "役職ロールを新設しました" };
  }

  // 3. 変更 (PUT)
  async updateRole(
    c: AppContext,
    id: string,
    input: UpdateRoleInput,
  ) {
    const { name, description } = input;

    if (id === "admin") {
      throw new BadRequestError(
        "システム基本ロールの情報を変更することはできません",
      );
    }

    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象のロールが見つかりません");
    }

    const cleanDescription = description ?? null;

    await this.repo.updateRole(id, {
      name,
      description: cleanDescription,
    });

    await logAuditEvent(c, "UPDATE_ROLE", RESOURCE_KEY, id, oldSnapshot, {
      id,
      name,
      description: cleanDescription,
    });

    return { success: true, message: "ロール情報を更新しました" };
  }

  // 4. 削除 (DELETE)
  async deleteRole(c: AppContext, id: string) {
    if (id === "admin") {
      throw new BadRequestError("システム基本ロールは削除できません");
    }

    try {
      const oldSnapshot = await this.repo.findById(id);

      await this.repo.deleteRole(id);

      await logAuditEvent(c, "DELETE_ROLE", RESOURCE_KEY, id, oldSnapshot, null);

      return { success: true, message: "ロールを削除しました" };
    } catch (err) {
      console.error("ロール削除エラー詳細:", err);

      let friendlyMessage = "ロールの削除中にエラーが発生しました。";
      if (isForeignKeyConstraintError(err)) {
        friendlyMessage =
          "このロールは、既にユーザーに割り当てられているか、承認フローの定義で使用されているため削除できません。先に該当する設定を変更してください。";
      } else if (err instanceof Error) {
        friendlyMessage = `削除エラーが発生しました。(${err.message})`;
      }

      throw new BadRequestError(friendlyMessage);
    }
  }

  // 5. CSVダウンロード
  async generateCsv(c: AppContext) {
    const result = await this.repo.findAll();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "EXPORT_ROLES_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: result.length,
    }),
    );

    const headers = ["id", "name", "description"];
    const rows = result.map((r) => {
      const escapedId = csvField(r.id || "");
      const escapedName = csvField(r.name || "");
      const escapedDesc = csvField(r.description || "");
      return [escapedId, escapedName, escapedDesc].join(",");
    });

    return toCsvBytes(buildCsvContent(headers, rows));
  }

  // 6. CSVインポート
  async importCsv(c: AppContext, file: File) {
    const text = await file.text();
    const allRows = parseCsv(text);

    if (allRows.length <= 1) {
      throw new BadRequestError("インポートするデータがありません");
    }

    if (allRows[0].join(",") !== "id,name,description") {
      throw new BadRequestError("CSVヘッダー(id,name,description)が一致しません");
    }

    const dataRows = allRows.slice(1);
    let successCount = 0;
    const isAuditEnabled = await checkAuditLogEnabled(c.env.COMPANY_SETTINGS);

    // TSK-016: ロールの書き込みは記録だけして最後に1回の batch で、監査ログもまとめて1回の batch で書き込む
    // (D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    const auditEntries: Parameters<typeof writeAuditLogs>[1][number][] = [];
    for (const columns of dataRows) {
      const [id, name, description] = columns;
      if (!id || !name) continue;

      const cleanId = id.trim().toLowerCase();

      await tx.repo.upsertRole({
        id: cleanId,
        name: name.trim(),
        description: description?.trim() || null,
        createdAt: new Date(),
      });

      auditEntries.push({
        action: "IMPORT_ROLE",
        tableName: RESOURCE_KEY,
        recordId: cleanId,
        oldValues: null,
        newValues: { id: cleanId, name, description },
      });
      successCount++;
    }
    await tx.commit();
    await writeAuditLogs(c, auditEntries, isAuditEnabled);

    return {
      success: true,
      message: `${successCount}件のロールをインポート・更新しました`,
    };
  }
}
