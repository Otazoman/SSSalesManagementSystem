import { formatJstDate, todayJst } from "shared/date/jst-date";
import {
  DepartmentsRepository,
  DepartmentWithParent,
  DepartmentRecord,
  DepartmentCsvRow,
} from "./departments.repository";
import { getActiveDepartmentById } from "./department-lookup";
import { checkAuditLogEnabled } from "../../../platform/audit/audit-check";
import { toCsvBytes, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { csvImportLineNumbers } from "../../../platform/csv/csv-import-table";
import { csvHeaderDateErrorMessage, readCsvDocumentDate } from "../../../platform/csv/csv-document-header";
import {
  CreateDepartmentInput,
  UpdateDepartmentInput,
} from "./departments.schema";
import { BadRequestError } from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { SortQuery } from "../../../platform/http/sort";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { AuditLogEntry, RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "admin_departments";

function toDepartmentDto(row: DepartmentWithParent) {
  return {
    surrogateId: row.surrogateId,
    id: row.id,
    name: row.name,
    parentDepartmentId:
      row.parentHumanId || row.parentDepartmentSurrogateId || null,
    parentDepartmentSurrogateId: row.parentDepartmentSurrogateId || null,
    memo: row.memo || null,
    validFrom: row.validFrom,
    validTo: row.validTo || null,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export class DepartmentsService {
  private repo: DepartmentsRepository;
  private scope: RequestScope;

  constructor(repo: DepartmentsRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 1. 一覧取得
  async getDepartments(
    status?: string,
    filter?: string,
    targetDateParam?: string,
    sort?: SortQuery,
  ) {
    const results: DepartmentWithParent[] = await this.repo.findDepartments(
      status,
      filter,
      targetDateParam,
      sort,
    );

    return results.map(toDepartmentDto);
  }

  async getDepartmentsPage(
    status: string | undefined,
    filter: string | undefined,
    targetDateParam: string | undefined,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [results, total] = await Promise.all([
      this.repo.findDepartmentsPage(status, filter, targetDateParam, params, sort),
      this.repo.countDepartments(status, filter, targetDateParam),
    ]);
    return buildListResponse(results.map(toDepartmentDto), buildPaginationMeta(params, total));
  }

  // 2. 個別追加
  async createDepartment(
    body: CreateDepartmentInput,
  ) {
    if (!body.id.trim()) {
      throw new BadRequestError("部署コードを入力してください");
    }

    const now = new Date();
    const db = this.repo.getDbInstance();
    const opId = await this.scope.operatorId();

    const validFromDate = body.validFrom ?? new Date(`${todayJst()}T00:00:00Z`);
    const validToDate = body.validTo ?? null;
    const newSurrogateId = String(crypto.randomUUID());

    const parentDept = body.parentDepartmentId
      ? await getActiveDepartmentById(
          db,
          String(body.parentDepartmentId),
          validFromDate,
        )
      : null;

    await this.repo.insertDepartment({
      surrogateId: newSurrogateId,
      id: body.id.trim(),
      name: body.name.trim(),
      parentDepartmentSurrogateId: parentDept?.surrogateId
        ? String(parentDept.surrogateId)
        : null,
      memo: body.memo ? body.memo.trim() : null,
      validFrom: validFromDate,
      validTo: validToDate,
      createdBy: opId,
      createdAt: now,
      updatedBy: opId,
      updatedAt: now,
    });

    await this.scope.recordAuditNow("CREATE_DEPARTMENT", RESOURCE_KEY, newSurrogateId, null, {
      id: body.id.trim(),
      name: body.name.trim(),
      parentDepartmentId: body.parentDepartmentId ?? null,
      validFrom: validFromDate,
    });

    return { success: true, message: "部署マスタを追加しました" };
  }

  // 3. 変更
  async updateDepartment(
    idOrSurrogate: string,
    body: UpdateDepartmentInput,
  ) {
    if (body.id !== undefined && !body.id.trim()) {
      throw new BadRequestError("部署コードを入力してください");
    }

    const now = new Date();
    const db = this.repo.getDbInstance();
    const opId = await this.scope.operatorId();

    const validFromDate = body.validFrom ?? new Date(`${todayJst()}T00:00:00Z`);
    const validToDate = body.validTo ?? null;

    const activeDept = await getActiveDepartmentById(db, idOrSurrogate, now);
    const targetSurrogateId = activeDept
      ? activeDept.surrogateId
      : idOrSurrogate;
    const targetHumanId = activeDept ? activeDept.id : idOrSurrogate;

    const oldSnapshot = await this.repo.findBySurrogateId(targetSurrogateId);

    const proposedParentHumanId = body.parentDepartmentId
      ? body.parentDepartmentId.trim()
      : null;

    if (proposedParentHumanId) {
      const allDepartments: DepartmentRecord[] = await this.repo.findAll();
      const getChildIdsRecursive = (currentId: string): Set<string> => {
        const childIds = new Set<string>();
        const findChildren = (parentId: string) => {
          const children = allDepartments.filter((d: DepartmentRecord) => {
            const parentRec = allDepartments.find(
              (p: DepartmentRecord) =>
                p.surrogateId === d.parentDepartmentSurrogateId,
            );
            return parentRec && parentRec.id === parentId;
          });
          children.forEach((child: DepartmentRecord) => {
            if (!childIds.has(child.id)) {
              childIds.add(child.id);
              findChildren(child.id);
            }
          });
        };
        findChildren(currentId);
        return childIds;
      };

      const currentChildrenSet = getChildIdsRecursive(targetHumanId);
      if (currentChildrenSet.has(proposedParentHumanId)) {
        throw new BadRequestError("エラー: 組織階層のループが検出されました");
      }
    }

    const parentDept = proposedParentHumanId
      ? await getActiveDepartmentById(db, proposedParentHumanId, validFromDate)
      : null;

    await this.repo.updateDepartment(targetSurrogateId, {
      id: (body.id || idOrSurrogate).trim(),
      name: body.name.trim(),
      parentDepartmentSurrogateId: parentDept?.surrogateId
        ? String(parentDept.surrogateId)
        : null,
      memo: body.memo ? body.memo.trim() : null,
      validFrom: validFromDate,
      validTo: validToDate,
      updatedBy: opId,
      updatedAt: now,
    });

    await this.scope.recordAuditNow(
      "UPDATE_DEPARTMENT",
      RESOURCE_KEY,
      targetSurrogateId,
      oldSnapshot,
      {
        id: body.id,
        name: body.name,
        parentDepartmentId: body.parentDepartmentId ?? null,
        validFrom: validFromDate,
        validTo: validToDate,
      },
    );

    return { success: true, message: "部署情報を変更しました" };
  }

  // 4. 無効化
  async suspendDepartment(
    idOrSurrogate: string,
  ) {
    const now = new Date();
    const db = this.repo.getDbInstance();
    const opId = await this.scope.operatorId();

    // 過去に無効化された部署も復元/再操作できるように、無効化対象の判定は「現在まで有効なもの」またはサロゲートキー直接指定を許容
    const activeDept = await getActiveDepartmentById(db, idOrSurrogate, now);
    const targetSurrogateId = activeDept
      ? activeDept.surrogateId
      : idOrSurrogate;

    const oldSnapshot = await this.repo.findBySurrogateId(targetSurrogateId);

    // 【修正点】即時無効化（廃止）とするため、validTo に現在時刻 (now) をセットする
    // (※業務要件で「本日いっぱいは有効」とする場合は 23:59:59.999 に設定してください)
    const disableValidTo = now;

    await this.repo.updateDepartment(targetSurrogateId, {
      validTo: disableValidTo,
      updatedBy: opId,
      updatedAt: now,
    });

    await this.scope.recordAuditNow(
      "SUSPEND_DEPARTMENT",
      RESOURCE_KEY,
      targetSurrogateId,
      oldSnapshot,
      { validTo: disableValidTo },
    );

    return { success: true, message: "部署を無効化しました" };
  }

  // 5. 復元
  async restoreDepartment(
    idOrSurrogate: string,
  ) {
    const now = new Date();
    const db = this.repo.getDbInstance();
    const opId = await this.scope.operatorId();

    const todayStart = new Date(`${todayJst()}T00:00:00Z`);

    const activeDept = await getActiveDepartmentById(db, idOrSurrogate, now);
    const targetSurrogateId = activeDept
      ? activeDept.surrogateId
      : idOrSurrogate;

    const oldSnapshot = await this.repo.findBySurrogateId(targetSurrogateId);

    await this.repo.updateDepartment(targetSurrogateId, {
      validFrom: todayStart,
      validTo: null,
      updatedBy: opId,
      updatedAt: now,
    });

    await this.scope.recordAuditNow(
      "RESTORE_DEPARTMENT",
      RESOURCE_KEY,
      targetSurrogateId,
      oldSnapshot,
      { validFrom: todayStart, validTo: null },
    );

    return { success: true, message: "部署を無期限として復元しました" };
  }

  // 6. CSVダウンロード
  async generateCsv(
    status?: string,
    filter?: string,
    targetDateParam?: string,
  ) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const result: DepartmentCsvRow[] = await this.repo.findForCsvExport(
      status,
      filter,
      targetDateParam,
    );
    assertCsvRowLimit(result);

    this.scope.recordAudit("EXPORT_DEPARTMENTS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: result.length,
    });

    const headers = [
      "id",
      "name",
      "parentDepartmentId",
      "memo",
      "validFrom",
      "validTo",
    ];

    const rows = result.map((d: DepartmentCsvRow) => {
      let fromStr = "";
      if (d.validFrom) {
        fromStr =
          d.validFrom instanceof Date
            ? formatJstDate(d.validFrom)
            : String(d.validFrom).split("T")[0];
      }

      let toStr = "";
      if (d.validTo) {
        toStr =
          d.validTo instanceof Date
            ? formatJstDate(d.validTo)
            : String(d.validTo).split("T")[0];
      }

      const cleanId = csvField(d.id || "");
      const cleanName = csvField(d.name || "");
      const cleanParentId = csvField(d.parentHumanId || "");
      const cleanMemo = csvField(d.memo || "");
      const cleanFrom = csvField(fromStr);
      const cleanTo = csvField(toStr);

      return [
        cleanId,
        cleanName,
        cleanParentId,
        cleanMemo,
        cleanFrom,
        cleanTo,
      ].join(",");
    });

    return toCsvBytes(buildCsvContent(headers, rows));
  }

  // 7. CSV一括インポート
  async bulkRegister(file: File) {
    const now = new Date();
    const opId = await this.scope.operatorId();

    const text = await file.text();
    const allRows = parseCsv(text);

    if (allRows.length <= 1) {
      throw new BadRequestError("インポートするデータがありません");
    }

    if (
      allRows[0].join(",") !==
      "id,name,parentDepartmentId,memo,validFrom,validTo"
    ) {
      throw new BadRequestError("CSVヘッダー書式が正しくありません");
    }

    const dataRows = allRows.slice(1);
    const parsedRows = [];
    const initialDepts: DepartmentRecord[] = await this.repo.findAll();

    // 有効期間(validFrom・validTo)の日付の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。行番号はファイル上の行)
    const lineNos = csvImportLineNumbers(text);
    const dateErrors = dataRows.flatMap((columns, rowIndex) => {
      if (columns.every((c) => !c?.trim())) return [];
      const [, , , , validFrom, validTo] = columns;
      return [
        csvHeaderDateErrorMessage(validFrom ?? null, "validFrom"),
        csvHeaderDateErrorMessage(validTo ?? null, "validTo"),
      ].flatMap((message) => (message ? [`${lineNos[rowIndex + 1]}行目: ${message}`] : []));
    });
    if (dateErrors.length > 0) throw new BadRequestError(dateErrors.join("\n"));

    // TSK-016: 書き込みは記録だけして、段階ごとに1回の batch で書き込む(D1 を使う回数を行数によらず一定にする)。
    // 親の部門は、1段階目(部門の登録・更新)を書き込んだ後の内容で探すため、1段階目と2段階目(親の設定)は別々の batch にする
    const firstTx = recordWritesForBatch(this.repo, this.scope.db);
    for (const [rowIndex, columns] of dataRows.entries()) {
      const [id, name, parentDepartmentId, memo, validFrom, validTo] = columns;
      // 空行(部署コードも部署名も空)は従来どおり読み飛ばす。部署コードが空白だけの行はエラーにする(空の部署コードを保存させない)
      if (!id?.trim() && !name?.trim()) continue;
      if (!id?.trim()) {
        throw new BadRequestError(`データ${rowIndex + 1}行目: 部署コードを入力してください`);
      }
      if (!id || !name) continue;

      const cleanId = id.trim();
      const cleanName = name.trim();
      const cleanParentId = parentDepartmentId?.trim() || null;
      const cleanMemo = memo?.trim() || null;

      const csvFromDate = readCsvDocumentDate(validFrom ?? null, "validFrom") ?? new Date(`${todayJst()}T00:00:00Z`);
      const csvToDate = readCsvDocumentDate(validTo ?? null, "validTo");

      const existingExactPeriodDept = initialDepts.find(
        (d: DepartmentRecord) =>
          d.id === cleanId &&
          new Date(d.validFrom).getTime() === csvFromDate.getTime(),
      );

      let finalSurrogateId = "";

      if (existingExactPeriodDept) {
        finalSurrogateId = existingExactPeriodDept.surrogateId;
        await firstTx.repo.updateDepartment(finalSurrogateId, {
          name: cleanName,
          memo: cleanMemo,
          validTo: csvToDate,
          updatedBy: opId,
          updatedAt: now,
        });
      } else {
        finalSurrogateId = String(crypto.randomUUID());
        await firstTx.repo.insertDepartment({
          surrogateId: finalSurrogateId,
          id: cleanId,
          name: cleanName,
          parentDepartmentSurrogateId: null,
          memo: cleanMemo,
          validFrom: csvFromDate,
          validTo: csvToDate,
          createdBy: opId,
          createdAt: now,
          updatedBy: opId,
          updatedAt: now,
        });
      }

      parsedRows.push({
        surrogateId: finalSurrogateId,
        id: cleanId,
        name: cleanName,
        parentDepartmentId: cleanParentId,
        csvFromDate,
      });
    }

    await firstTx.commit();

    const allLatestDepts: DepartmentRecord[] = await this.repo.findAll();
    let successCount = 0;
    const isAuditEnabled = await checkAuditLogEnabled(this.scope.env.COMPANY_SETTINGS);
    const secondTx = recordWritesForBatch(this.repo, this.scope.db);
    const auditEntries: AuditLogEntry[] = [];

    for (const row of parsedRows) {
      let parentSurrogateId: string | null = null;

      if (row.parentDepartmentId && row.parentDepartmentId !== "") {
        const targetTime = row.csvFromDate.getTime();

        const matchedParent = allLatestDepts.find((d: DepartmentRecord) => {
          if (d.id !== row.parentDepartmentId) return false;

          const pFrom = new Date(d.validFrom).getTime();
          const isFromValid = pFrom <= targetTime;
          const isToValid =
            d.validTo === null || new Date(d.validTo).getTime() >= targetTime;

          return isFromValid && isToValid;
        });

        parentSurrogateId = matchedParent ? matchedParent.surrogateId : null;
      }

      await secondTx.repo.updateDepartment(row.surrogateId, {
        parentDepartmentSurrogateId: parentSurrogateId,
        updatedBy: opId,
        updatedAt: now,
      });

      const currentFinal = allLatestDepts.find(
        (d: DepartmentRecord) => d.surrogateId === row.surrogateId,
      );

      auditEntries.push({
        action: "BULK_IMPORT_DEPARTMENT",
        tableName: RESOURCE_KEY,
        recordId: row.surrogateId,
        oldValues: null,
        newValues: currentFinal,
      });
      successCount++;
    }
    await secondTx.commit();
    await this.scope.recordAuditsNow(auditEntries, isAuditEnabled);

    return {
      success: true,
      message: `CSVから ${successCount} 件の組織マスタ(期間リレーション含む)を完全同期しました`,
    };
  }
}
