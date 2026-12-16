import { BusinessLocationsRepository } from "./business-locations.repository";
import { BusinessLocationUpsertInput } from "./business-locations.schema";
import { BUSINESS_LOCATION_STATUSES } from "shared/master/business-locations";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import {
  BadRequestError,
  NotFoundError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineBusinessLocationInitialStatus } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import { generateUniqueMasterCode } from "../../../platform/id/resolve-master-id";
import { SortQuery } from "../../../platform/http/sort";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "master_business_locations";

type BusinessLocationSearchParams = { id?: string; name?: string; status?: string };

export class BusinessLocationsService {
  private repo: BusinessLocationsRepository;
  private scope: RequestScope;

  constructor(repo: BusinessLocationsRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async getBusinessLocations(searchParams: BusinessLocationSearchParams, sort?: SortQuery) {
    return await this.repo.findBusinessLocations(searchParams, sort);
  }

  async getBusinessLocationsPage(
    searchParams: BusinessLocationSearchParams,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findBusinessLocationsPage(searchParams, params, sort),
      this.repo.countBusinessLocations(searchParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerBusinessLocation(
    body: BusinessLocationUpsertInput,
  ) {
    const operatorId = await this.scope.operatorId();
    // 承認機能展開(Item5方式): クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で強制する
    const status = await determineBusinessLocationInitialStatus(this.scope.env.COMPANY_SETTINGS);
    // マスタコード自動採番: コード未入力時のみmaster_code_formatsの設定に基づき自動採番する
    const resolvedId =
      body.id?.trim() ||
      (await generateUniqueMasterCode(this.scope.env, "business_locations", (id) =>
        this.repo.findById(id).then((r) => !!r),
      ));
    await this.repo.createBusinessLocation({ ...body, id: resolvedId, status }, operatorId);

    try {
      this.scope.recordAudit("CREATE_BUSINESS_LOCATION", RESOURCE_KEY, resolvedId, null, {
          id: resolvedId,
          name: body.name,
          status,
        });
    } catch (e) {}

    return { success: true, id: resolvedId };
  }

  async updateBusinessLocation(
    id: string,
    body: BusinessLocationUpsertInput,
  ) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);

    await this.repo.updateBusinessLocation(id, body, operatorId);

    try {
      this.scope.recordAudit("UPDATE_BUSINESS_LOCATION", RESOURCE_KEY, id, oldSnapshot, {
          id,
          name: body.name,
        });
    } catch (e) {}
  }

  async suspendBusinessLocation(id: string) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象の営業拠点が見つかりません");
    }

    await this.repo.updateStatus(id, "suspended", operatorId, new Date());

    try {
      this.scope.recordAudit("SUSPEND_BUSINESS_LOCATION", RESOURCE_KEY, id, oldSnapshot, {
          status: "suspended",
        });
    } catch (e) {}
  }

  async deleteBusinessLocation(id: string) {
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("対象の営業拠点が見つかりません");
    }
    // Item5: 他マスタと同じ制約。無効化(suspended)済みのデータのみ物理削除できる
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の営業拠点のみ物理削除できます",
      );
    }

    try {
      await this.repo.deleteBusinessLocation(id);
    } catch (err) {
      throw new BadRequestError(
        "この営業拠点は、すでに他のデータで参照されているため削除できません",
      );
    }

    try {
      this.scope.recordAudit("DELETE_BUSINESS_LOCATION", RESOURCE_KEY, id, oldSnapshot, null);
    } catch (e) {}
  }

  async generateCsv(searchParams: BusinessLocationSearchParams) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findAllForCsv(searchParams));
    const headers = ["id", "name", "postalCode", "address", "phoneNumber", "faxNumber", "status", "memo"];

    const rows = data.map((w: Record<string, unknown>) => {
      const getVal = (camel: string, snake: string) => {
        const val = w[camel] !== undefined ? w[camel] : w[snake];
        return val === null || val === undefined ? "" : String(val);
      };

      return [
        csvField(`${getVal("id", "id")}`),
        csvField(getVal("name", "name")),
        csvField(`${getVal("postalCode", "postal_code")}`),
        csvField(getVal("address", "address")),
        csvField(`${getVal("phoneNumber", "phone_number")}`),
        csvField(`${getVal("faxNumber", "fax_number")}`),
        csvField(`${getVal("status", "status")}`),
        csvField(getVal("memo", "memo")),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(csvData: string) {
    // TSK-023: 承認機能が有効な間は、取り込む行を仮登録(temporary)で書く。既存の行は、仮登録のままで申請中でない行だけ上書きできる
    const approvalOn = (await determineBusinessLocationInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const operatorId = await this.scope.operatorId();
    const allRows = parseCsv(csvData);
    if (allRows.length <= 1) {
      throw new BadRequestError("CSVにデータ行が含まれていません");
    }

    const header = allRows[0].map((h) => h.trim());
    const idxId = header.indexOf("id");
    const idxName = header.indexOf("name");
    const idxPostal = header.indexOf("postalCode");
    const idxAddress = header.indexOf("address");
    const idxPhone = header.indexOf("phoneNumber");
    const idxFax = header.indexOf("faxNumber");
    const idxStatus = header.indexOf("status");
    const idxMemo = header.indexOf("memo");

    if (idxId === -1 || idxName === -1) {
      throw new BadRequestError("CSVに必要な列(id, name)がありません");
    }

    // BUG-039 と同じ方針: 全行の status を先に確かめ、1行でも不正なら何も書き込まない(行番号は ファイル上の行)
    // status は任意。空欄は "active"(従来どおり)。3つ以外の値は、その行の誤りとして報告する(大文字・前後の空白は受け付ける)
    const statusErrors: string[] = [];
    const keyRows: { rowNo: number; key: string }[] = [];
    allRows.slice(1).forEach((cols, i) => {
      if (!cols[idxId] || !cols[idxName]) return;
      keyRows.push({ rowNo: i + 2, key: cols[idxId] });
      if (!readCsvStatus(idxStatus !== -1 ? cols[idxStatus] : null, BUSINESS_LOCATION_STATUSES)) {
        statusErrors.push(csvStatusErrorMessage(i + 2, BUSINESS_LOCATION_STATUSES));
      }
    });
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
        label: "営業拠点",
      });
      if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
    }

    let count = 0;
    let currentProcessingId = "UNKNOWN";

    try {
      // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
      const tx = recordWritesForBatch(this.repo, this.scope.db);
      for (const cols of allRows.slice(1)) {
        const rawId = cols[idxId];
        const rawName = cols[idxName];

        if (!rawId || !rawName) continue;
        currentProcessingId = rawId;

        const parsedStatus = readCsvStatus(idxStatus !== -1 ? cols[idxStatus] : null, BUSINESS_LOCATION_STATUSES);
        const row = {
          id: rawId,
          name: rawName,
          postalCode: idxPostal !== -1 ? cols[idxPostal] || null : null,
          address: idxAddress !== -1 ? cols[idxAddress] || null : null,
          phoneNumber: idxPhone !== -1 ? cols[idxPhone] || null : null,
          // REQ-003: faxNumber の列が無い CSV(以前の形式)では FAX を変えない
          faxNumber: idxFax !== -1 ? cols[idxFax] || null : undefined,
          status: approvalOn ? "temporary" : (parsedStatus?.status ?? "active"),
          memo: idxMemo !== -1 ? cols[idxMemo] || null : null,
        };

        await tx.repo.upsertBusinessLocationFromCsv(row, operatorId);
        count++;
      }
      // まとめて書き込むため、失敗してもどの行かは分からない(対象コードは UNKNOWN になる)
      currentProcessingId = "UNKNOWN";
      await tx.commit();

      try {
        this.scope.recordAudit("BULK_IMPORT_BUSINESS_LOCATIONS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
            processedCount: count,
          });
      } catch (auditErr) {}

      return { count, approvalOn };
    } catch (err: unknown) {
      throw new Error(
        `インポート失敗(対象コード: ${currentProcessingId}): ${(err instanceof Error && err.message) || "データ保存に失敗しました。"}`,
      );
    }
  }
}
