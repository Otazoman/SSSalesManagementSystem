import { PartnersRepository } from "./partners.repository";
import {
  CreatePartnerInput,
  UpdatePartnerInput,
  QueryInput,
  PARTNER_STATUSES,
} from "./partners.schema";
import { deleteOrphanedR2Attachments } from "../../../platform/r2/delete-orphaned-attachments";
import { generateAttachmentKey } from "../../../platform/r2/generate-attachment-key";
import { withBom, buildCsvContent, assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import {
  BadRequestError,
  NotFoundError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineInitialStatus } from "../../../workflow-engine/settings";
import { generateUniqueMasterCode } from "../../../platform/id/resolve-master-id";
import { SortQuery } from "../../../platform/http/sort";
import { csvField } from "../../../platform/csv/csv-writer";
import { assertNotWarehousePartner } from "../../../platform/partners/warehouse-partner";
import * as schema from "../../../db/schema";
import { inArray } from "drizzle-orm";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";
import {
  collectCsvOverwriteErrors,
  csvApprovalImportMessage,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";

const RESOURCE_KEY = "master_partners";

// scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(19-07 案B・19-08 案C。段階D で全 service を統一)。
export class PartnersService {
  constructor(
    private readonly repo: PartnersRepository,
    private readonly scope: RequestScope,
  ) {}

  async getList(query: QueryInput, sort?: SortQuery) {
    return await this.repo.findMany(query, sort);
  }

  /** 取引先コードの一括取得(一覧と同じ形)。件数の上限は route で検査する */
  async getByIds(ids: string[]) {
    return await this.repo.findRecordsByIds(ids);
  }

  async getListPage(
    query: QueryInput,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findManyPage(query, params, sort),
      this.repo.countMany(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async create(data: CreatePartnerInput) {
    const operatorId = await this.scope.operatorId();

    // マスタコード自動採番: コード未入力時のみmaster_code_formatsの設定に基づき自動採番する。
    // 手入力されたコードが重複していた場合は従来通り明示的なエラーで弾く(黙って差し替えない)
    const resolvedId =
      data.id?.trim() ||
      (await generateUniqueMasterCode(this.scope.env, "partners", (id) =>
        this.repo.findById(id).then((r) => !!r),
      ));
    // REQ-006: 種類「倉庫」・倉庫コードと同じ番号の取引先は、取引先マスタからは登録しない(倉庫マスタに合わせて自動で作る)
    await assertNotWarehousePartner(this.scope.db, resolvedId, data.type);

    const existing = await this.repo.findById(resolvedId);
    if (existing) {
      throw new BadRequestError(
        "登録エラー: 指定された取引先コードは既に存在します",
      );
    }

    // 追加要望A/Item5: クライアントが送ってきたstatusは信用せず、会社設定の承認フラグから
    // サーバー側で強制する(quotesのcreateQuote()がstatus:"DRAFT"を固定するのと同じ考え方)。
    const serverStatus = await determineInitialStatus(
      this.scope.env.COMPANY_SETTINGS,
    );
    const dataWithServerStatus = { ...data, id: resolvedId, status: serverStatus };

    await this.repo.create(dataWithServerStatus, operatorId);

    this.scope.recordAudit("CREATE_PARTNER", RESOURCE_KEY, resolvedId, null, {
      id: resolvedId,
      name: data.name,
      status: serverStatus,
    });

    return { success: true, message: "取引先を登録しました", id: resolvedId };
  }

  async update(id: string, data: UpdatePartnerInput) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("更新対象の取引先が存在しません");
    }
    // REQ-006: 倉庫の取引先は倉庫マスタで直す
    await assertNotWarehousePartner(this.scope.db, id, data.type);

    // 【R2クリーンアップ】不要になった旧R2ファイルをバケットから削除
    const oldAttachments = await this.repo.findAttachmentsByPartnerId(id);
    await deleteOrphanedR2Attachments(
      this.scope.env.PARTNERS_BUCKET,
      oldAttachments,
      (data.attachments || []).map((att) => att.attachmentR2Path),
    );

    await this.repo.update(id, data, operatorId);

    this.scope.recordAudit("UPDATE_PARTNER", RESOURCE_KEY, id, oldSnapshot, {
      id,
      name: data.name,
      status: data.status,
    });

    return { success: true, message: "取引先情報を更新しました" };
  }

  async suspend(id: string) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("対象の取引先が存在しません");
    }
    // REQ-006: 倉庫の取引先は倉庫マスタで直す
    await assertNotWarehousePartner(this.scope.db, id);

    await this.repo.updateStatus(id, "suspended", operatorId);

    this.scope.recordAudit("SUSPEND_PARTNER", RESOURCE_KEY, id, oldSnapshot, {
      id,
      status: "suspended",
    });

    return { success: true, message: "取引先を停止状態に変更しました" };
  }

  async purge(id: string) {
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("削除対象の取引先が存在しません");
    }
    // REQ-006: 倉庫の取引先は倉庫マスタで直す
    await assertNotWarehousePartner(this.scope.db, id);

    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効状態の取引先のみ物理削除できます",
      );
    }

    // 物理削除前に、紐づく全R2ファイルを削除
    const attachments = await this.repo.findAttachmentsByPartnerId(id);
    for (const att of attachments) {
      if (att.storageType === "R2" && att.attachmentR2Path) {
        const cleanKey = att.attachmentR2Path.replace(/^partners\//, "");
        try {
          await this.scope.env.PARTNERS_BUCKET.delete(`partners/${cleanKey}`);
        } catch (e) {
          console.error("物理削除時のR2ファイル削除失敗", e);
        }
      }
    }

    await this.repo.delete(id);

    this.scope.recordAudit("PURGE_PARTNER", RESOURCE_KEY, id, oldSnapshot, null);

    return { success: true, message: "取引先データを完全削除しました" };
  }

  // ファイルアップロード処理（partners/ プレフィックスに変更）
  async uploadFile(file: File) {
    const r2Key = generateAttachmentKey("partners", file.name);

    await this.scope.env.PARTNERS_BUCKET.put(r2Key, file.stream(), {
      httpMetadata: { contentType: file.type },
    });

    return {
      success: true,
      fileName: file.name,
      attachmentR2Path: r2Key,
    };
  }

  // ファイル配信処理(DB経由: partnerId + attachmentId から添付ファイルレコードを引いてR2から配信)
  async getFile(
    partnerId: string,
    attachmentId: string,
  ): Promise<
    | { type: "redirect"; redirectUrl: string }
    | {
        type: "file";
        body: ReadableStream | null;
        contentType: string;
        contentDisposition: string;
      }
    | null
  > {
    const attachment = await this.repo.findAttachmentByIdAndPartnerId(
      attachmentId,
      partnerId,
    );
    if (!attachment) return null;

    if (attachment.storageType !== "R2" || !attachment.attachmentR2Path) {
      if (attachment.externalUrl) {
        return { type: "redirect", redirectUrl: attachment.externalUrl };
      }
      return null;
    }

    const object = await this.scope.env.PARTNERS_BUCKET.get(
      attachment.attachmentR2Path,
    );

    if (!object) return null;

    const contentType =
      object.httpMetadata?.contentType || "application/octet-stream";
    const isPreviewable =
      contentType.startsWith("image/") || contentType === "application/pdf";
    const contentDisposition = isPreviewable
      ? "inline"
      : `attachment; filename="${encodeURIComponent(attachment.fileName)}"`;

    return {
      type: "file",
      body: object.body,
      contentType,
      contentDisposition,
    };
  }

  async downloadCsv(query: QueryInput) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findMany(query, {}, LIST_CSV_FETCH_LIMIT));

    this.scope.recordAudit("EXPORT_PARTNERS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: data.length,
    });

    const headers = [
      "id",
      "name",
      "type",
      "postalCode",
      "address",
      "phone",
      "fax",
      "creditLimit",
      "closingDay",
      "paymentMonthOffset",
      "paymentDay",
      "paymentMethod",
      "status",
      "memo",
      "qualifiedInvoiceNumber",
      "corporateNumber",
    ];

    const rows = data.map((x) =>
      [
        csvField(`${x.id}`),
        csvField(`${x.name || ""}`),
        csvField(`${x.type || "CUSTOMER"}`),
        csvField(`${x.postalCode || ""}`),
        csvField(`${x.address || ""}`),
        csvField(`${x.phone || ""}`),
        csvField(`${x.fax || ""}`),
        x.creditLimit ?? 0,
        x.closingDay ?? 0,
        x.paymentMonthOffset ?? 0,
        x.paymentDay ?? 0,
        csvField(`${x.paymentMethod || ""}`),
        csvField(`${x.status || "active"}`),
        csvField(`${x.memo || ""}`),
        csvField(`${x.qualifiedInvoiceNumber || ""}`),
        csvField(`${x.corporateNumber || ""}`),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegister(file: File) {
    // TSK-023: 承認機能が有効な間は、状態を仮登録で書く(CSV の状態列は無視する)。
    // 既存の取引先は、仮登録のままで承認申請中でない行だけ上書きできる(それ以外は行ごとの誤りにして何も書かない)
    const approvalOn = (await determineInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const opId = await this.scope.operatorId();
    const now = new Date();

    const text = await file.text();
    const allRows = parseCsv(text);

    let successCount = 0;

    // 追加要望L-4-a: 番号の形式は書き込み前に全行を検証する(途中で失敗して一部だけ反映されるのを防ぐ)
    for (const cols of allRows.slice(1)) {
      if (cols.length <= 14 || !cols[0] || !cols[1]) continue;
      const qualified = (cols[14] || "").trim();
      const corporate = (cols[15] || "").trim();
      if (qualified && !/^T\d{13}$/.test(qualified)) {
        throw new BadRequestError(`${cols[0]}: 適格事業者番号は「T」+13桁の数字で指定してください`);
      }
      if (corporate && !/^\d{13}$/.test(corporate)) {
        throw new BadRequestError(`${cols[0]}: 法人番号は13桁の数字で指定してください`);
      }
    }
    // TSK-016: 既存の取引先と倉庫は、行ごとではなく最初にまとめて読む(D1 を使う回数を行数によらず一定にする)
    const csvIds = allRows.slice(1).map((cols) => cols[0]).filter((id): id is string => !!id);
    const existingById = new Map((await this.repo.findByIds(csvIds)).map((p) => [p.id, p]));
    const db = this.scope.db;
    const newIds = csvIds.filter((id) => !existingById.has(id));
    const warehouseIds = new Set(
      (
        await fetchInChunks(newIds, (chunk) =>
          db.select({ id: schema.warehouses.id }).from(schema.warehouses).where(inArray(schema.warehouses.id, chunk)),
        )
      ).map((w) => w.id),
    );

    // REQ-006: 倉庫コードと同じ番号の新しい取引先は登録しない(倉庫の取引先の番号のため)
    for (const cols of allRows.slice(1)) {
      if (cols.length <= 1 || !cols[0] || !cols[1] || cols[2]?.trim() === "WAREHOUSE") continue;
      if (existingById.has(cols[0])) continue;
      if (warehouseIds.has(cols[0])) throw new BadRequestError(`${cols[0]}: 倉庫コードと同じ番号のため、取引先として登録できません`);
    }

    // ステータスの列は取引先の状態(active・temporary・suspended)だけを受け付ける。空欄は active(従来どおり)。
    // 不正な値は、1件も書き込む前に行ごとのエラーにまとめて返す(全件か無しか。BUG-039)
    const statusErrors: string[] = [];
    allRows.slice(1).forEach((cols, index) => {
      const [id, name, type] = cols;
      if (!id || !name) return;
      if (type?.trim() === "WAREHOUSE" || existingById.get(id)?.type === "WAREHOUSE") return;
      if (!readCsvStatus(cols[12], PARTNER_STATUSES)) {
        statusErrors.push(csvStatusErrorMessage(index + 2, PARTNER_STATUSES));
      }
    });
    if (statusErrors.length > 0) {
      throw new BadRequestError(statusErrors.join("\n"));
    }

    if (approvalOn) {
      // 承認機能が有効: 書き込む行(新規・既存。倉庫の取引先は除く)のうち、既存の行が上書きできるかを確かめる(1件も書かない)
      const writeRows = allRows
        .slice(1)
        .map((cols, index) => ({ cols, rowNo: index + 2 }))
        .filter(({ cols }) => {
          const [id, name, type] = cols;
          if (!id || !name) return false;
          return !(type?.trim() === "WAREHOUSE" || existingById.get(id)?.type === "WAREHOUSE");
        });
      const existingIds = writeRows.map(({ cols }) => cols[0]).filter((id) => existingById.has(id));
      const pendingIds = await findPendingApprovalTargetIds(this.scope.db, "master_partners", existingIds);
      const approvedIds = await findApprovalHistoryBlockedTargetIds(this.scope.db, "master_partners", existingIds);
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: writeRows.map(({ cols, rowNo }) => ({ rowNo, key: cols[0] })),
        existingStatusByKey: new Map([...existingById].map(([id, p]) => [id, p.status])),
        overwritableStatuses: ["temporary"],
        pendingKeys: pendingIds,
approvedHistoryKeys: approvedIds,
        label: "取引先コード",
      });
      if (overwriteErrors.length > 0) {
        throw new BadRequestError(overwriteErrors.join("\n"));
      }
    }

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(途中で失敗した時に半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allRows.slice(1)) {
      const [
        id,
        name,
        type,
        postalCode,
        address,
        phone,
        fax,
        creditLimit,
        closingDay,
        paymentMonthOffset,
        paymentDay,
        paymentMethod,
        status,
        memo,
        qualifiedInvoiceNumber,
        corporateNumber,
      ] = cols;

      if (!id || !name) continue;
      // REQ-006: 倉庫の取引先(CSV に出力された行も)は取り込まない(倉庫マスタに合わせて自動で作るため)
      if (type?.trim() === "WAREHOUSE" || existingById.get(id)?.type === "WAREHOUSE") continue;

      // 追加要望L-4-a: 番号列(末尾2列)がある新形式CSVのみ反映する(検証は上の事前ループで実施済み)。
      // 旧形式CSVでは既存の番号を変更しない
      const hasNumberColumns = cols.length > 14;
      const normalizedQualified = (qualifiedInvoiceNumber || "").trim();
      const normalizedCorporate = (corporateNumber || "").trim();

      const safeStatus = approvalOn ? "temporary" : (readCsvStatus(status, PARTNER_STATUSES)?.status ?? "active");

      await tx.repo.upsertBulkItem(
        {
          id,
          name,
          type: type || "CUSTOMER",
          postalCode: postalCode || null,
          address: address || null,
          phone: phone || null,
          fax: fax || null,
          creditLimit: creditLimit ? Number(creditLimit) : 0,
          closingDay: closingDay ? Number(closingDay) : 0,
          paymentMonthOffset: paymentMonthOffset
            ? Number(paymentMonthOffset)
            : 0,
          paymentDay: paymentDay ? Number(paymentDay) : 0,
          paymentMethod: paymentMethod || null,
          status: safeStatus,
          memo: memo || null,
          ...(hasNumberColumns && {
            qualifiedInvoiceNumber: normalizedQualified || null,
            corporateNumber: normalizedCorporate || null,
          }),
        },
        opId,
        now,
      );
      successCount++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_PARTNERS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: successCount,
    });

    return {
      success: true,
      message: approvalOn
        ? csvApprovalImportMessage(successCount, "temporary")
        : `CSVから ${successCount} 件の取引先データを同期しました`,
    };
  }
}
