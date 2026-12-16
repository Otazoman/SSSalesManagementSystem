import { formatJstDate, todayJst } from "shared/date/jst-date";
import { ItemStructuresRepository } from "./item-structures.repository";
import {
  GetItemStructuresQuery,
  RegisterItemStructureInput,
} from "./item-structures.schema";
import { withBom, buildCsvContent, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  BadRequestError,
  NotFoundError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineItemStructureInitialStatus } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import { SortQuery } from "../../../platform/http/sort";
import { csvField } from "../../../platform/csv/csv-writer";
import { assertCsvQuantityColumn, QUANTITY_DECIMALS_ERROR_CODE } from "../../../platform/quantity/quantity";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import { csvHeaderDateErrorMessage, readCsvDocumentDate } from "../../../platform/csv/csv-document-header";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";

// 品目構成の CSV の状態の列で受け付ける値(画面の選択肢・DB の status と同じ3つ)
const ITEM_STRUCTURE_CSV_STATUSES = ["active", "temporary", "suspended"] as const;

const RESOURCE_KEY = "master_structures";

// TSK-023: 承認 ON の時、既存の構成を CSV で上書きできない行の誤り。try の中でも、この誤りはそのまま返す
const CSV_OVERWRITE_ERROR_CODE = "CSV_OVERWRITE_REFUSED";
// 行の誤り(空欄・親子の不正・品目の無し・取引停止・重複・番号の重複・状態)。全行をまとめて返す
const CSV_ROW_ERROR_CODE = "CSV_ROW_INVALID";

// 構成の行の表示と照合に使うキー(親・子・版の組。承認 ON の上書き確認で使う)
const structureDisplayKey = (parentItemId: string, childItemId: string, revision: string) =>
  `親 ${parentItemId} / 子 ${childItemId} / 版 ${revision}`;

export class ItemStructuresService {
  constructor(
    private repo: ItemStructuresRepository,
    private scope: RequestScope,
  ) {}

  async getItemStructures(query: GetItemStructuresQuery, sort?: SortQuery) {
    return await this.repo.findManyWithDetails(query, sort);
  }

  async getItemStructuresPage(
    query: GetItemStructuresQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findManyWithDetailsPage(query, params, sort),
      this.repo.countManyWithDetails(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerItemStructure(input: RegisterItemStructureInput) {
    const parentItemId = input.parentItemId.trim();
    const childItemId = input.childItemId.trim();
    const revision = input.revision?.trim() || "1.0";
    const quantityRequired = Number(input.quantityRequired || 1);
    const now = new Date();
    const validFrom = input.validFrom ? new Date(input.validFrom) : new Date(`${todayJst()}T00:00:00Z`);
    const validTo = input.validTo ? new Date(input.validTo) : null;
    const memo = input.memo || null;

    if (parentItemId === childItemId) {
      throw new BadRequestError(
        "統制エラー: 自分自身を構成部品(子品目)として登録することはできません",
      );
    }

    const childCheck = await this.repo.findItemById(childItemId);
    if (!childCheck) {
      throw new BadRequestError("指定された子部品が存在しません");
    }
    if (childCheck.status === "suspended") {
      throw new BadRequestError(
        `統制エラー: 子部品「${childCheck.name}」は取引停止状態のため構成に採用できません`,
      );
    }

    const opId = await this.scope.operatorId();
    const checkEx = await this.repo.findByParentChildRev(
      parentItemId,
      childItemId,
      revision,
    );

    if (checkEx) {
      const oldSnapshot = { ...checkEx };
      // 承認機能展開: statusが明示指定されていればそれを優先(承認フローの仮ロック/申請時の
      // 最終ステータス指定に使う)。未指定の場合は既存レコードのstatusを維持する
      // (員数等のフィールド編集だけでstatusが意図せず変わらないようにする)
      const nextStatus = input.status || checkEx.status || "temporary";

      await this.repo.update(checkEx.id, {
        quantityRequired,
        validFrom,
        validTo,
        memo,
        status: nextStatus,
        updatedBy: opId,
        updatedAt: now,
      });

      this.scope.recordAudit("UPDATE_STRUCTURE", RESOURCE_KEY, checkEx.id, oldSnapshot, {
        parentItemId,
        childItemId,
        revision,
        quantityRequired,
        status: nextStatus,
      });

      return {
        success: true,
        id: checkEx.id,
        message: `リビジョン [${revision}] の構成数量を更新しました`,
      };
    }

    // 承認機能展開: クライアントの送信値は受け付けず、会社設定の承認フラグからサーバー側で
    // 強制する(フロント側が承認申請時に明示的にstatus="temporary"を送ってくる場合はそちらを優先する)
    const status =
      input.status || (await determineItemStructureInitialStatus(this.scope.env.COMPANY_SETTINGS));

    const newId = `BOM-${parentItemId}-${childItemId}-${revision.replace(/\./g, "_")}-${Date.now()}`;
    await this.repo.insert({
      id: newId,
      parentItemId,
      childItemId,
      quantityRequired,
      revision,
      validFrom,
      validTo,
      memo,
      status,
      createdBy: opId,
      createdAt: now,
      updatedBy: opId,
      updatedAt: now,
    });

    this.scope.recordAudit("CREATE_STRUCTURE", RESOURCE_KEY, newId, null, {
      parentItemId,
      childItemId,
      revision,
      quantityRequired,
      status,
    });

    return {
      success: true,
      id: newId,
      message: `リビジョン [${revision}] の親子構成を新規定義しました`,
    };
  }

  async suspendItemStructure(id: string) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const oldSnapshot = await this.repo.findById(id);
    if (!oldSnapshot) {
      throw new NotFoundError("該当構成レコードが見つかりません");
    }

    await this.repo.updateStatus(id, "suspended", opId, now);

    this.scope.recordAudit("SUSPEND_STRUCTURE", RESOURCE_KEY, id, oldSnapshot, {
      status: "suspended",
    });

    return { success: true, message: "品目構成の定義を無効化しました" };
  }

  async deleteItemStructure(id: string) {
    const before = await this.repo.findById(id);
    if (!before) {
      throw new NotFoundError("該当構成レコードが見つかりません");
    }
    // 他マスタ(商品/単位/商品単価等)と同じく、無効化(suspended)を経由した構成のみ
    // 物理削除を許可する(承認待ち・利用中のデータをうっかり削除できてしまう事故を防ぐ)
    if (before.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の構成定義のみ物理削除できます",
      );
    }

    await this.repo.delete(id);

    this.scope.recordAudit("DELETE_STRUCTURE", RESOURCE_KEY, id, { ...before }, null);

    return { success: true, message: "品目構成の定義を削除しました" };
  }

  async downloadCsv(query: GetItemStructuresQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const list = assertCsvRowLimit(await this.repo.findAllForCsv(query));

    this.scope.recordAudit("EXPORT_BOM_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      count: list.length,
    });

    const headers = [
      "id",
      "parentItemId",
      "childItemId",
      "quantityRequired",
      "revision",
      "childUnitPrice",
      "subTotalCost",
      "validFrom",
      "validTo",
      "memo",
      "status",
    ];

    const rows = list.map((x) => {
      const subTotalCost = x.quantityRequired * x.childUnitPrice;
      return [
        csvField(`${x.id}`),
        csvField(`${x.parentItemId}`),
        csvField(`${x.childItemId}`),
        x.quantityRequired,
        csvField(`${x.revision}`),
        x.childUnitPrice,
        subTotalCost,
        csvField(`${x.validFrom ? formatJstDate(new Date(x.validFrom)) : ""}`),
        csvField(`${x.validTo ? formatJstDate(new Date(x.validTo)) : ""}`),
        csvField(`${x.memo || ""}`),
        csvField(`${x.status || "active"}`),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkRegisterCsv(fileText: string) {
    // TSK-023: 承認機能が有効な間は、取り込む行を仮登録(temporary)で書く。既存の構成は、仮登録のままで申請中でない行だけ上書きできる
    const approvalOn = (await determineItemStructureInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
    const opId = await this.scope.operatorId();
    const now = new Date();
    let lineIdx = 1;
    let currentId = "不明";

    try {
      const allRows = parseCsv(fileText);
      // TSK-015: 書き込みの前に数量の列(4列目)を全行確かめる
      assertCsvQuantityColumn(allRows, 3);

      // TSK-016: 品目と既存の構成は、行ごとではなく最初にまとめて読む。書き込みは記録だけして、最後に1回の batch で書き込む
      // (D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
      const dataRows = allRows.slice(1);
      const parentIds = dataRows.map((cols) => cols[1]).filter((id): id is string => !!id);
      const childIds = dataRows.map((cols) => cols[2]).filter((id): id is string => !!id);
      const itemById = new Map((await this.repo.findItemsByIds([...parentIds, ...childIds])).map((item) => [item.id, item]));
      // 同じ親・子・版の構成(findByParentChildRev と同じ条件)。書き込む前に読んだ既存の構成だけを入れる
      // (CSV の行どうしの重複は、下の行ごとの確認で誤りにするため、ここでは書き足さない)
      const structureKey = (parentItemId: string, childItemId: string, revision: string) =>
        JSON.stringify([parentItemId, childItemId, revision]);
      const structureByKey = new Map<string, { id: string; status: string }>();
      const existingStructures = await this.repo.findByParentItemIds(parentIds);
      for (const structure of existingStructures) {
        const key = structureKey(structure.parentItemId, structure.childItemId, structure.revision);
        if (!structureByKey.has(key)) structureByKey.set(key, { id: structure.id, status: structure.status });
      }
      // 番号(id)が既に使われているかも、書き込む前に行ごとに確かめる(既存の番号、または CSV の前の行で使った番号)
      const usedStructureIds = new Set(
        (await this.repo.findByIds(dataRows.map((cols) => cols[0]).filter((id): id is string => !!id))).map((s) => s.id),
      );

      // 行の誤りは、書き込みの前に全行をまとめて確かめる(BUG-039 と同じく、1行でも誤りがあれば何も書かない)。
      // 全部空欄の行は無視する。それ以外は、状態・親子(空欄・同一・品目の有無・取引停止)・同じ親子版の重複・番号を見て、
      // 誤りを行番号(ファイル上の行。ヘッダーは1行目)付きで全部並べる
      const rowErrors: string[] = [];
      const writeRows: { rowNo: number; cols: string[]; finalId: string }[] = [];
      const firstLineByKey = new Map<string, number>();
      dataRows.forEach((cols, i) => {
        const rowNo = i + 2;
        if (cols.every((c) => !c.trim())) return;
        const [id, parentItemId, childItemId, , revision, validFrom, validTo, , status] = cols;

        const statusOk = !!readCsvStatus(status, ITEM_STRUCTURE_CSV_STATUSES);
        if (!statusOk) rowErrors.push(csvStatusErrorMessage(rowNo, ITEM_STRUCTURE_CSV_STATUSES));
        // 有効期間(validFrom・validTo)の日付の誤りも、行番号つきで並べる(誤りの行は書き込まない)
        for (const message of [csvHeaderDateErrorMessage(validFrom ?? null, "validFrom"), csvHeaderDateErrorMessage(validTo ?? null, "validTo")]) {
          if (message) rowErrors.push(`${rowNo}行目: ${message}`);
        }

        const blankNames = [...(parentItemId ? [] : ["親品目コード"]), ...(childItemId ? [] : ["子部品コード"])];
        const pCheck = itemById.get(parentItemId);
        const cCheck = itemById.get(childItemId);
        let structureError: string | null = null;
        if (blankNames.length > 0) {
          structureError = `${rowNo}行目: ${blankNames.join("・")}が空欄です`;
        } else if (parentItemId === childItemId) {
          structureError = `${rowNo}行目: 親と子に同じ品目「${parentItemId}」は指定できません(統制エラー: 自分自身を構成部品として登録することはできません)`;
        } else if (!pCheck) {
          structureError = `${rowNo}行目: 親品目「${parentItemId}」が登録されていません`;
        } else if (!cCheck) {
          structureError = `${rowNo}行目: 子部品「${childItemId}」が登録されていません`;
        } else if (cCheck.status === "suspended") {
          structureError = `${rowNo}行目: 統制エラー: 子部品「${cCheck.name}」は取引停止状態のため構成に採用できません`;
        }
        if (structureError) {
          rowErrors.push(structureError);
          return;
        }

        // 同じ親・子・版の行が CSV にもう1行ある時は、後の行を、最初の行の番号付きで誤りにする
        const targetRev = revision || "1.0";
        const key = structureKey(parentItemId, childItemId, targetRev);
        const firstLine = firstLineByKey.get(key);
        if (firstLine !== undefined) {
          rowErrors.push(
            `${rowNo}行目: ${structureDisplayKey(parentItemId, childItemId, targetRev)} は${firstLine}行目と重複しています(同じ親・子・版の構成は1つのCSVに1行だけ書けます)`,
          );
          return;
        }
        firstLineByKey.set(key, rowNo);
        if (!statusOk) return;

        // 新規の行は、番号(id)が空欄なら自動で作る番号を使う。既に使われていれば、その行の誤りにする
        const finalId = id || `BOM-${parentItemId}-${childItemId}-${targetRev.replace(/\./g, "_")}-${Date.now()}`;
        if (!structureByKey.has(key)) {
          if (usedStructureIds.has(finalId)) {
            rowErrors.push(`${rowNo}行目: 品目構成の番号[${finalId}]は既に使われています`);
            return;
          }
          usedStructureIds.add(finalId);
        }
        writeRows.push({ rowNo, cols, finalId });
      });
      if (rowErrors.length > 0) throw new BadRequestError(rowErrors.join("\n"), CSV_ROW_ERROR_CODE);

      // TSK-023(承認 ON): 書き込む行(上の確認を通った行)の既存の構成を確かめる。
      // 仮登録のままで申請中でないものだけ上書きできる。1行でも外れたら何も書かない(書き込みは最後の batch まで無い)
      if (approvalOn) {
        const overwriteRows = writeRows.map(({ rowNo, cols }) => {
          const [, parentItemId, childItemId, , revision] = cols;
          return { rowNo, key: structureDisplayKey(parentItemId, childItemId, revision || "1.0") };
        });
        const existingStatusByKey = new Map<string, string | null>();
        const existingIdByKey = new Map<string, string>();
        for (const s of existingStructures) {
          const key = structureDisplayKey(s.parentItemId, s.childItemId, s.revision);
          if (existingStatusByKey.has(key)) continue;
          existingStatusByKey.set(key, s.status);
          existingIdByKey.set(key, s.id);
        }
        const pendingIds = await this.repo.findPendingApprovalIds([...existingIdByKey.values()]);
        const pendingKeys = new Set([...existingIdByKey].filter(([, id]) => pendingIds.has(id)).map(([key]) => key));
        const approvedIds = await this.repo.findApprovalHistoryIds([...existingIdByKey.values()]);
        const approvedHistoryKeys = new Set(
          [...existingIdByKey].filter(([, id]) => approvedIds.has(id)).map(([key]) => key),
        );
        const overwriteErrors = collectCsvOverwriteErrors({
          rows: overwriteRows,
          existingStatusByKey,
          overwritableStatuses: ["temporary"],
          pendingKeys,
          approvedHistoryKeys,
          label: "品目構成",
        });
        if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"), CSV_OVERWRITE_ERROR_CODE);
      }

      const tx = recordWritesForBatch(this.repo, this.scope.db);

      let count = 0;
      for (const { rowNo, cols, finalId } of writeRows) {
        lineIdx = rowNo;
        const [
          ,
          parentItemId,
          childItemId,
          quantityRequired,
          revision,
          validFrom,
          validTo,
          memo,
          status,
        ] = cols;

        currentId = `親: ${parentItemId} -> 子: ${childItemId}`;

        const vFrom = readCsvDocumentDate(validFrom ?? null, "validFrom") ?? new Date(`${todayJst()}T00:00:00Z`);
        const vTo = readCsvDocumentDate(validTo ?? null, "validTo");
        const targetRev = revision || "1.0";
        // 状態は明示された時だけ使う(空欄は null。新規は temporary、既存は今の状態のまま)
        // 承認 ON の間は、CSV の状態によらず仮登録(temporary)で書く
        const explicitStatus = approvalOn ? "temporary" : (readCsvStatus(status, ITEM_STRUCTURE_CSV_STATUSES)?.status ?? null);
        const targetStatus = explicitStatus ?? "temporary";

        const checkEx = structureByKey.get(structureKey(parentItemId, childItemId, targetRev));

        if (checkEx) {
          await tx.repo.update(checkEx.id, {
            quantityRequired: Number(quantityRequired || 1),
            validFrom: vFrom,
            validTo: vTo,
            memo: memo || null,
            // statusが明示指定されている行のみ上書きし、未指定なら既存値を維持する
            status: explicitStatus ? targetStatus : checkEx.status,
            updatedBy: opId,
            updatedAt: now,
          });
        } else {
          await tx.repo.insert({
            id: finalId,
            parentItemId,
            childItemId,
            quantityRequired: Number(quantityRequired || 1),
            revision: targetRev,
            validFrom: vFrom,
            validTo: vTo,
            memo: memo || null,
            status: targetStatus,
            createdBy: opId,
            createdAt: now,
            updatedBy: opId,
            updatedAt: now,
          });
        }
        count++;
      }
      // まとめて書き込むため、失敗してもどの行かは分からない
      currentId = "不明";
      await tx.commit();

      this.scope.recordAudit("BULK_IMPORT_BOM_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
        processedCount: count,
      });

      return {
        success: true,
        message: approvalOn
          ? csvApprovalImportMessage(count, "temporary")
          : `CSVから ${count} 件の品目構成(BOM)データを正常に同期しました`,
      };
    } catch (e) {
      if (
        e instanceof BadRequestError &&
        (e.code === QUANTITY_DECIMALS_ERROR_CODE || e.code === CSV_ROW_ERROR_CODE || e.code === CSV_OVERWRITE_ERROR_CODE)
      ) throw e;
      throw new BadRequestError(
        `CSV解析エラー(${lineIdx}行目付近 [${currentId}]): データ構造を確認してください`,
      );
    }
  }

  async getActiveParents() {
    return await this.repo.findActiveParents();
  }
}
