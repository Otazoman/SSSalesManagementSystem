import { PartnerContactsRepository } from "./partner-contacts.repository";
import {
  CreateContactInput,
  UpdateContactInput,
  QueryInput,
} from "./partner-contacts.schema";
import { withBom, buildCsvContent, assertCsvRowLimit, LIST_CSV_FETCH_LIMIT } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  appendCsvNotice,
  csvImportLineNumbers,
  csvSkippedDocumentsNotice,
} from "../../../platform/csv/csv-import-table";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determinePartnerContactInitialStatus } from "../../../workflow-engine/settings";
import { generateUniqueMasterCode } from "../../../platform/id/resolve-master-id";
import { SortQuery } from "../../../platform/http/sort";
import {
  PARTNER_CONTACT_DOCUMENT_TYPES,
  normalizeDocumentTypes,
  type PartnerContactDocumentType,
} from "../../../constants/contact-document-types";
import { csvField } from "../../../platform/csv/csv-writer";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";
import {
  collectCsvOverwriteErrors,
  csvApprovalImportMessage,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";

const RESOURCE_KEY = "master_contacts";

// V-5: 帳票の指定が無い新規担当者の既定。従来の「メール送信対象」フラグに従う(ONなら全帳票)
function defaultDocumentTypes(isEmailTarget: boolean): PartnerContactDocumentType[] {
  return isEmailTarget ? [...PARTNER_CONTACT_DOCUMENT_TYPES] : [];
}

// 担当者コード・取引先・種別のどれかが空の行の報告文(担当者コードが空でも報告できるよう、伝票用の csvSkippedDocumentsNotice は使わない)
function blankFieldRowsNotice(lineNos: readonly number[]): string {
  if (lineNos.length === 0) return "";
  return `担当者コード・取引先・種別のどれかが空のため取り込まなかった行: ${lineNos.map((n) => `${n}行目`).join("、")}`;
}

// CSVの帳票列の区切り(カンマはCSVの区切りと衝突するため使わない)。取込では「:」「;」のどちらも受け付ける
const DOCUMENT_TYPES_CSV_SEPARATOR = ":";
const DOCUMENT_TYPES_HEADER = "documentTypes";

function parseDocumentTypesCell(cell: string, rowNo: number): PartnerContactDocumentType[] {
  const keys = cell
    .split(/[:;]/)
    .map((k) => k.trim())
    .filter((k) => k !== "");
  const invalid = keys.find((k) => !(PARTNER_CONTACT_DOCUMENT_TYPES as readonly string[]).includes(k));
  if (invalid) {
    throw new BadRequestError(
      `CSVの${rowNo}行目: 帳票の指定「${invalid}」は不正です(指定できる値: ${PARTNER_CONTACT_DOCUMENT_TYPES.join(", ")})`,
    );
  }
  return normalizeDocumentTypes(PARTNER_CONTACT_DOCUMENT_TYPES, keys);
}

// scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(19-07 案B・19-08 案C。段階D で全 service を統一)。
export class PartnerContactsService {
  constructor(
    private readonly repo: PartnerContactsRepository,
    private readonly scope: RequestScope,
  ) {}

  async getList(query: QueryInput, sort?: SortQuery) {
    return await this.repo.findMany(query, sort);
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

  async create(data: CreateContactInput) {
    const operatorId = await this.scope.operatorId();

    const targetPartner = await this.repo.findPartnerById(data.partnerId);
    if (!targetPartner) {
      throw new BadRequestError(
        "登録エラー: 指定された取引先コードがマスタに存在しません",
      );
    }

    if (targetPartner.status === "suspended") {
      throw new BadRequestError(
        `登録拒否: 取引先「${targetPartner.name}」は現在取引停止中のため、新しく担当者を登録することはできません`,
      );
    }

    // Item5: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で強制する
    const status = await determinePartnerContactInitialStatus(
      this.scope.env.COMPANY_SETTINGS,
    );

    // マスタコード自動採番: コード未入力時のみmaster_code_formatsの設定に基づき自動採番する
    const resolvedId =
      data.id?.trim() ||
      (await generateUniqueMasterCode(this.scope.env, "partner_contacts", (id) =>
        this.repo.findById(id).then((r) => !!r),
      ));
    const { documentTypes, ...contactData } = data;
    const resolvedData = { ...contactData, id: resolvedId };

    // V-5: 帳票の指定が無い場合(旧クライアント等)は、isEmailTargetに従い全帳票/送らない
    await this.repo.create(
      resolvedData,
      documentTypes ?? defaultDocumentTypes(data.isEmailTarget),
      operatorId,
      status,
    );

    this.scope.recordAudit("CREATE_PARTNER_CONTACT", RESOURCE_KEY, resolvedId, null, {
      id: resolvedId,
      partnerId: data.partnerId,
      contactType: data.contactType,
      name: data.name,
      email: data.email,
      status,
    });

    return { success: true, message: "担当者を登録しました", status, id: resolvedId };
  }

  async suspend(id: string) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("対象の担当者が見つかりません");
    }

    await this.repo.updateStatus(id, "suspended", operatorId, new Date());

    this.scope.recordAudit("SUSPEND_PARTNER_CONTACT", RESOURCE_KEY, id, oldSnapshot, {
      id,
      status: "suspended",
    });

    return { success: true, message: "担当者を無効化しました" };
  }

  async update(id: string, data: UpdateContactInput) {
    const operatorId = await this.scope.operatorId();
    const oldSnapshot = await this.repo.findById(id);

    await this.repo.update(id, data, operatorId);

    this.scope.recordAudit("UPDATE_PARTNER_CONTACT", RESOURCE_KEY, id, oldSnapshot, {
      id,
      partnerId: data.partnerId,
      contactType: data.contactType,
      name: data.name,
      email: data.email,
    });

    return { success: true, message: "担当者情報を更新しました" };
  }

  async delete(id: string) {
    const oldSnapshot = await this.repo.findById(id);

    if (!oldSnapshot) {
      throw new NotFoundError("削除対象の担当者が見つかりません");
    }

    // Item5: partners.purge()と同じ制約。無効化(suspended)済みのデータのみ物理削除できる
    if (oldSnapshot.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の担当者のみ物理削除できます",
      );
    }

    await this.repo.delete(id);

    this.scope.recordAudit("DELETE_PARTNER_CONTACT", RESOURCE_KEY, id, oldSnapshot, null);

    return { success: true, message: "担当者を削除しました" };
  }

  async downloadCsv(query: QueryInput) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const data = assertCsvRowLimit(await this.repo.findMany(query, {}, LIST_CSV_FETCH_LIMIT));

    this.scope.recordAudit("EXPORT_PARTNER_CONTACTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: data.length,
    });

    const headers = [
      "id",
      "partnerId",
      "contactType",
      "internalUserId",
      "name",
      "email",
      "phone",
      "fax",
      "departmentName",
      "isEmailTarget",
      "memo",
      DOCUMENT_TYPES_HEADER,
    ];

    const rows = data.map((x) =>
      [
        csvField(`${x.id}`),
        csvField(`${x.partnerId}`),
        csvField(`${x.contactType}`),
        csvField(`${x.internalUserId || ""}`),
        csvField(`${x.name || ""}`),
        csvField(`${x.email || ""}`),
        csvField(`${x.phone || ""}`),
        csvField(`${x.fax || ""}`),
        csvField(`${x.departmentName || ""}`),
        x.isEmailTarget ? 1 : 0,
        csvField(`${x.memo || ""}`),
        csvField(`${x.documentTypes.join(DOCUMENT_TYPES_CSV_SEPARATOR)}`),
      ].join(","),
    );

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegister(file: File) {
    // TSK-023: 承認機能が有効な間は、状態を仮登録で書く(既存の担当者の状態は変えないため、既存の行は仮登録のものだけ上書きできる)。
    // それ以外の既存の行は行ごとの誤りにして、1件も書かない
    const approvalOn = (await determinePartnerContactInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const opId = await this.scope.operatorId();
    const now = new Date();

    const text = await file.text();
    const allRows = parseCsv(text);
    const lineNos = csvImportLineNumbers(text);

    const partnerStatusMap = await this.repo.getAllPartnerStatusMap();

    // V-5: 帳票列(documentTypes)がある場合はその内容で置き換える(空欄=どの帳票も送らない)。
    // 列が無い旧形式のCSVでは、既存の担当者は帳票の設定を変えず、新規の担当者はisEmailTargetに従う。
    // 不正な帳票の指定は、1件も書き込む前にエラーにする
    const documentTypesColumn = allRows[0]?.findIndex((h) => h.trim() === DOCUMENT_TYPES_HEADER) ?? -1;
    const documentTypesByRow = new Map<number, PartnerContactDocumentType[]>();
    if (documentTypesColumn >= 0) {
      allRows.slice(1).forEach((cols, index) => {
        documentTypesByRow.set(index, parseDocumentTypesCell(cols[documentTypesColumn] ?? "", index + 2));
      });
    }
    const existingIds = await this.repo.findAllIds();
    // BUG-008: 新規の担当者は、画面の登録と同じく承認機能の有効/無効で状態を決める(無効なら有効)。
    // 以前は状態を設定せず、DB の既定値(仮登録)で登録されていた
    const initialStatus = await determinePartnerContactInitialStatus(this.scope.env.COMPANY_SETTINGS);

    if (approvalOn) {
      // 承認機能が有効: 書き込む行(取引先・必須列がそろう行。既存の担当者は取引停止の取引先でも書く)を、書く前に確かめる
      const writeRows = allRows
        .slice(1)
        .map((cols, index) => ({ cols, rowNo: index + 2 }))
        .filter(({ cols }) => {
          const [id, partnerId, contactType] = cols;
          return !!id && !!partnerId && !!contactType && partnerStatusMap.has(partnerId);
        });
      const writeIds = writeRows.map(({ cols }) => cols[0]).filter((id) => existingIds.has(id));
      const existingStatusByKey = await this.repo.findStatusByIds(writeIds);
      const pendingIds = await findPendingApprovalTargetIds(this.scope.db, "master_contacts", writeIds);
      const approvedIds = await findApprovalHistoryBlockedTargetIds(this.scope.db, "master_contacts", writeIds);
      const overwriteErrors = collectCsvOverwriteErrors({
        rows: writeRows.map(({ cols, rowNo }) => ({ rowNo, key: cols[0] })),
        existingStatusByKey,
        overwritableStatuses: ["temporary"],
        pendingKeys: pendingIds,
approvedHistoryKeys: approvedIds,
        label: "担当者コード",
      });
      if (overwriteErrors.length > 0) {
        throw new BadRequestError(overwriteErrors.join("\n"));
      }
    }

    let successCount = 0;
    let skipCount = 0;
    const skipDetails: string[] = [];
    // 取引先マスタに無い取引先の行(取り込まない)。担当者IDごとに行番号を集め、完了メッセージで報告する
    const unknownPartnerDocs = new Map<string, number[]>();
    // 担当者コード・取引先・種別のどれかが空の行(取り込まない)。全項目が空の行は報告しない
    const blankFieldLineNos: number[] = [];

    // TSK-016: 書き込みは記録だけして、最後に1回の batch で書き込む(D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const [rowIndex, cols] of allRows.slice(1).entries()) {
      const [
        id,
        partnerId,
        contactType,
        internalUserId,
        name,
        email,
        phone,
        fax,
        departmentName,
        isEmailTarget,
        memo,
      ] = cols;

      if (!id || !partnerId || !contactType) {
        // 必須の項目が空の行は取り込まず、行番号を報告する(全項目が空の行は報告しない)
        if (cols.some((c) => c.trim() !== "")) blankFieldLineNos.push(lineNos[rowIndex + 1]);
        continue;
      }

      const partnerInfo = partnerStatusMap.get(partnerId);
      if (!partnerInfo) {
        // 取引先マスタに無い取引先の行は取り込まず、行番号つきで報告する(他の行は通常どおり取り込む)
        unknownPartnerDocs.set(id, [...(unknownPartnerDocs.get(id) ?? []), lineNos[rowIndex + 1]]);
        continue;
      }

      if (partnerInfo.status === "suspended") {
        // TSK-016: 既存かどうかは、最初にまとめて読んだ担当者の番号で見る(行ごとに読まない)
        if (!existingIds.has(id)) {
          skipCount++;
          if (skipDetails.length < 3)
            skipDetails.push(`${id}(${partnerInfo.name})`);
          continue;
        }
      }

      await tx.repo.upsertBulkItem(
        {
          id,
          partnerId,
          contactType,
          internalUserId: internalUserId || null,
          name: name || null,
          email: email || null,
          phone: phone || null,
          fax: fax || null,
          departmentName: departmentName || null,
          isEmailTarget: isEmailTarget === "1",
          memo: memo || null,
          status: initialStatus,
        },
        opId,
        now,
        documentTypesColumn >= 0
          ? documentTypesByRow.get(rowIndex)
          : existingIds.has(id)
            ? undefined
            : defaultDocumentTypes(isEmailTarget === "1"),
      );
      successCount++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_PARTNER_CONTACTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: successCount,
      skippedSuspendedCount: skipCount,
    });

    let returnMessage = approvalOn
      ? csvApprovalImportMessage(successCount, "temporary")
      : `CSVから ${successCount} 件の担当者データを同期しました。`;
    if (skipCount > 0) {
      returnMessage += ` なお、取引停止中のアカウントに紐づく新規担当者 ${skipCount} 件 [対象コード例: ${skipDetails.join(", ")}] の追加処理をビジネスロジックに基づき安全にスキップしました。`;
    }
    returnMessage = appendCsvNotice(returnMessage, blankFieldRowsNotice(blankFieldLineNos));
    returnMessage = appendCsvNotice(
      returnMessage,
      csvSkippedDocumentsNotice("取引先マスタに無い取引先", unknownPartnerDocs),
    );

    return { success: true, message: returnMessage };
  }
}
