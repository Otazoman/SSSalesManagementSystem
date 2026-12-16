import { AccountsRepository } from "./accounts.repository";
import {
  GetAccountsQuery,
  RegisterAccountInput,
  UpdateAccountInput,
} from "./accounts.schema";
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
import { determineAccountInitialStatus } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import { SortQuery } from "../../../platform/http/sort";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "master_accounts";

// 勘定科目の CSV の status 列で受け付ける値(画面の選択肢・DB の status と同じ3つ)
const ACCOUNT_CSV_STATUSES = ["active", "temporary", "suspended"] as const;

/**
 * service が使うリポジトリの形(組み立てはルーターで行う)。テストでは、必要なメソッドだけを持つ偽物を渡せる。
 */
export type AccountsServiceRepository = Pick<
  AccountsRepository,
  | "findMany" | "findManyPage" | "countMany" | "findByCode" | "insert" | "update" | "delete" | "bulkUpsert"
  | "findStatusesByCodes" | "findPendingApprovalCodes" | "findApprovalHistoryCodes"
>;

export class AccountsService {
  // scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(段階D で全 service を統一)
  constructor(
    private readonly repo: AccountsServiceRepository,
    private readonly scope: RequestScope,
  ) {}

  async getAccounts(query: GetAccountsQuery, sort?: SortQuery) {
    return await this.repo.findMany(query, sort);
  }

  async getAccountsPage(
    query: GetAccountsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findManyPage(query, params, sort),
      this.repo.countMany(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerAccount(input: RegisterAccountInput) {
    const opId = await this.scope.operatorId();
    // 承認機能展開: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で強制する
    const status = await determineAccountInitialStatus(this.scope.env.COMPANY_SETTINGS);

    await this.repo.insert({
      code: input.code,
      name: input.name,
      externalMappingCode: input.externalMappingCode || null,
      status,
      memo: input.memo || null,
      createdBy: opId,
      createdAt: new Date(),
      updatedBy: opId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("CREATE_ACCOUNT_SUBJECT", RESOURCE_KEY, input.code, null, {
      code: input.code,
      name: input.name,
      externalMappingCode: input.externalMappingCode || null,
      status,
      memo: input.memo || null,
    });

    return {
      success: true,
      message: "科目を登録しました",
      status,
    };
  }

  async suspendAccount(code: string) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const oldSnapshot = await this.repo.findByCode(code);
    if (!oldSnapshot) {
      throw new NotFoundError("対象の科目が見つかりません");
    }

    await this.repo.update(code, {
      status: "suspended",
      updatedBy: opId,
      updatedAt: now,
    });

    this.scope.recordAudit("SUSPEND_ACCOUNT_SUBJECT", RESOURCE_KEY, code, oldSnapshot, {
      status: "suspended",
    });

    return { success: true, message: "該当科目を利用停止しました" };
  }

  async updateAccount(code: string, input: UpdateAccountInput) {
    const opId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findByCode(code);

    const nextStatus = input.status || oldSnapshot?.status || "temporary";

    await this.repo.update(code, {
      name: input.name,
      externalMappingCode: input.externalMappingCode || null,
      status: nextStatus,
      memo: input.memo || null,
      updatedBy: opId,
      updatedAt: new Date(),
    });

    this.scope.recordAudit("UPDATE_ACCOUNT_SUBJECT", RESOURCE_KEY, code, oldSnapshot, {
      code,
      name: input.name,
      externalMappingCode: input.externalMappingCode || null,
      status: nextStatus,
      memo: input.memo || null,
    });

    return { success: true, message: "科目を更新しました" };
  }

  async deleteAccount(code: string) {
    const oldSnapshot = await this.repo.findByCode(code);

    if (!oldSnapshot) {
      throw new NotFoundError("対象の科目が見つかりません");
    }
    // 他マスタ(商品/倉庫/商品単価)と同じく、無効化(suspended)を経由した科目のみ物理削除を許可する。
    // 以前はactiveのみ拒否していたため、無効化を挟まずtemporaryから直接削除できてしまっていた。
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の科目のみ物理削除できます",
      );
    }

    try {
      await this.repo.delete(code);
    } catch (err) {
      if (isForeignKeyConstraintError(err)) {
        throw new BadRequestError(
          "この科目は品目や在庫トランザクションで既に使用されているため削除できません",
        );
      }
      throw err; // 予期せぬエラーは上方に投げて 500 キャッチへ導く
    }

    this.scope.recordAudit("DELETE_ACCOUNT_SUBJECT", RESOURCE_KEY, code, oldSnapshot, null);

    return { success: true, message: "科目を削除しました" };
  }

  async downloadCsv(query: GetAccountsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findMany(query, {}, LIST_CSV_FETCH_LIMIT));

    this.scope.recordAudit("EXPORT_ACCOUNTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: data.length,
    });

    const headers = ["code", "name", "externalMappingCode", "status", "memo"];
    const rows = data.map((a) =>
      [
        csvField(`${a.code}`),
        csvField(a.name),
        csvField(a.externalMappingCode || ""),
        csvField(`${a.status}`),
        csvField(a.memo || ""),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(fileText: string) {
    // TSK-023: 承認機能が有効な間は、取り込む行を仮登録(temporary)で書く。既存の科目は、仮登録のままで申請中でない行だけ上書きできる
    const approvalOn = (await determineAccountInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const opId = await this.scope.operatorId();
    const allRows = parseCsv(fileText);

    const recordsToInsert = [];
    const keyRows: { rowNo: number; key: string }[] = [];
    // BUG-039 と同じ方針: 1行でも status が不正なら何も書き込まない(行番号はファイル上の行)。空欄は temporary(従来どおり)
    const statusErrors: string[] = [];
    for (const [i, [code, name, externalMappingCode, status, memo]] of allRows.slice(1).entries()) {
      if (!code || !name) continue;

      const parsedStatus = readCsvStatus(status, ACCOUNT_CSV_STATUSES);
      if (!parsedStatus) {
        statusErrors.push(csvStatusErrorMessage(i + 2, ACCOUNT_CSV_STATUSES));
        continue;
      }

      recordsToInsert.push({
        code,
        name,
        externalMappingCode: externalMappingCode || null,
        status: approvalOn ? "temporary" : (parsedStatus.status ?? "temporary"),
        memo: memo || null,
        opId,
      });
      keyRows.push({ rowNo: i + 2, key: code });
    }
    if (statusErrors.length > 0) throw new BadRequestError(statusErrors.join("\n"));

    // TSK-023: 承認 ON の間は、既存の行のうち仮登録のままで申請中でないものだけ上書きできる。1行でも外れたら何も書かない
    if (approvalOn) {
      const existingStatusByKey = await this.repo.findStatusesByCodes(keyRows.map((r) => r.key));
      const pendingKeys = await this.repo.findPendingApprovalCodes(keyRows.map((r) => r.key));
      const approvedKeys = await this.repo.findApprovalHistoryCodes(keyRows.map((r) => r.key));
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: keyRows,
        existingStatusByKey,
        overwritableStatuses: ["temporary"],
        pendingKeys,
        approvedHistoryKeys: approvedKeys,
        label: "科目",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }

    const count = await this.repo.bulkUpsert(recordsToInsert);

    this.scope.recordAudit("BULK_IMPORT_ACCOUNTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    return {
      success: true,
      message: approvalOn
        ? csvApprovalImportMessage(count, "temporary")
        : `${count}件の科目をパース・同期しました(新規追加分は承認待ち状態となります)`,
    };
  }
}
