import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import type { SearchPurchaseRequisitionsQuery } from "./purchase-requisition.schema"; // PERF-14: 一覧と同じ検索条件の型
import { csvSearchConditions } from "../../../platform/csv/csv-search-conditions"; // PERF-14: 監査ログの検索条件
import { buildPurchaseRequisitionItemInsertRow } from "./purchase-requisition-item-mapper";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import {
  parseCsvImportLines,
  createCsvColumnFinder,
  readCsvCell,
  csvImportLineNumbers,
  collectCsvDocumentsMissingField,
  csvSkippedDocumentsNotice,
  appendCsvNotice,
} from "../../../platform/csv/csv-import-table";
import {
  CSV_DOCUMENT_STATUSES,
  csvDocumentHeaderErrors,
  readCsvDocumentCode,
} from "../../../platform/csv/csv-document-header";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { parseCsvQuantity } from "../../../platform/quantity/quantity";
import { BadRequestError } from "../../../platform/http/http-error";
import { PURCHASE_REQUISITION_CATEGORIES } from "shared/purchase/requisitions";
import { isPurchaseRequisitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { collectCsvOverwriteErrors, csvApprovalImportMessage } from "../../../platform/csv/csv-approval-import";
import type { RequestScope } from "../../../platform/http/request-scope";

// quote-csv.service.tsと同じ方針。CSVエクスポート・インポートを担当
export class PurchaseRequisitionCsvService {
  private repo: PurchaseRequisitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // PERF-14: 一覧と同じ検索条件(query)で絞る。条件が無ければ全件(従来どおり)
  async exportCsv(query: SearchPurchaseRequisitionsQuery = {}) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rawData = assertCsvRowLimit(await this.repo.findExportRequisitionsWithDetails(query));

    this.scope.recordAudit("EXPORT_PURCHASE_REQUISITIONS_CSV", RESOURCE_KEY, "ALL_RECORDS", null, {
      recordCount: rawData.length,
      // PERF-14: 検索条件を監査ログに残す(一覧の searchConditions と同じ形)
      searchConditions: csvSearchConditions(query),
    });

    const headers = [
      "id",
      "title",
      "departmentSurrogateId",
      "applicantId",
      "inputPersonEmployeeNumber",
      "requestType",
      "status",
      "partnerId",
      "partnerName",
      "partnerInputType",
      "projectId",
      "totalAmount",
      "taxAmount",
      "memo",
      "itemId",
      "itemName",
      "inputType",
      "quantity",
      "estimatedUnitPrice",
      "unitCode",
      "taxCategoryCode",
      "itemMemo",
    ];

    const rows = rawData.map((row) => {
      const r = row.purchase_requests;
      const item = row.purchase_request_items;

      return [
        csvField(`${r.id}`),
        csvField(r.title),
        csvField(`${r.departmentSurrogateId}`),
        csvField(`${r.applicantId}`),
        csvField(`${r.inputPersonEmployeeNumber || ""}`),
        csvField(`${r.requestType}`),
        csvField(`${r.status}`),
        csvField(`${r.partnerId || ""}`),
        csvField(r.partnerName),
        csvField(`${r.partnerInputType || "MASTER"}`),
        csvField(`${r.projectId || ""}`),
        r.totalAmount ?? 0,
        r.taxAmount ?? 0,
        csvField(r.memo),
        csvField(`${item?.itemId || ""}`),
        csvField(item?.itemName),
        csvField(`${item?.inputType || "MASTER"}`),
        item?.quantity ?? 0,
        item?.estimatedUnitPrice ?? 0,
        csvField(`${item?.unitCode || ""}`),
        csvField(`${item?.taxCategoryCode || ""}`),
        csvField(item?.memo),
      ].join(",");
    });

    return withBom(buildCsvContent(headers, rows));
  }

  async bulkImportCsv(file: File) {
    const opId = await this.scope.operatorId();
    const text = await file.text();

    const allLines = parseCsvImportLines(text);
    if (!allLines) {
      return {
        success: true,
        message: "同期する有効なデータがありませんでした",
      };
    }

    const getIdx = createCsvColumnFinder(allLines[0]);

    const idxId = getIdx(["id"]);
    const idxTitle = getIdx(["title"]);
    const idxDept = getIdx(["departmentsurrogateid", "department_surrogate_id"]);
    const idxApplicant = getIdx(["applicantid", "applicant_id"]);
    const idxInputPerson = getIdx(["inputpersonemployeenumber", "input_person_employee_number"]);
    const idxRequestType = getIdx(["requesttype", "request_type"]);
    const idxStatus = getIdx(["status"]);
    const idxPartnerId = getIdx(["partnerid", "partner_id"]);
    const idxPartnerName = getIdx(["partnername", "partner_name"]);
    const idxPartnerInputType = getIdx(["partnerinputtype", "partner_input_type"]);
    const idxProjectId = getIdx(["projectid", "project_id"]);
    const idxTotalAmount = getIdx(["totalamount", "total_amount"]);
    const idxTaxAmount = getIdx(["taxamount", "tax_amount"]);
    const idxMemo = getIdx(["memo"]);
    const idxItemId = getIdx(["itemid", "item_id"]);
    const idxItemName = getIdx(["itemname", "item_name"]);
    const idxInputType = getIdx(["inputtype", "input_type"]);
    const idxQuantity = getIdx(["quantity"]);
    const idxUnitPrice = getIdx(["estimatedunitprice", "estimated_unit_price"]);
    const idxUnitCode = getIdx(["unitcode", "unit_code"]);
    const idxTaxCategoryCode = getIdx(["taxcategorycode", "tax_category_code"]);
    const idxItemMemo = getIdx(["itemmemo", "item_memo"]);

    // 部署が空・取引先が空の行を含む伝票は、その伝票の行を全て飛ばして報告する(ファイルの行番号つき)。
    // 取引先が空は、取引先ID(partnerId)が空の時。購買申請の画面は取引先をマスタから選ぶ必要があり、
    // 保存 API も partnerId を必須にしているため、取引先名(partnerName)だけでは取引先とみなさない
    const lineNos = csvImportLineNumbers(text);
    const blankDeptDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: readCsvCell(cols, idxId) ?? "",
        missing: readCsvCell(cols, idxDept) === null,
        lineNo: lineNos[i + 1],
      })),
    );
    const blankPartnerDocs = collectCsvDocumentsMissingField(
      allLines.slice(1).map((cols, i) => ({
        id: readCsvCell(cols, idxId) ?? "",
        missing: readCsvCell(cols, idxPartnerId) === null,
        lineNo: lineNos[i + 1],
      })),
    );
    // 状態の誤りは、書き込む前に全行をまとめて確かめる(1行でも誤りがあれば何も書かない。誤りは行番号つきで全部並べる)
    // TSK-029: 購買区分(requestType)の値も同じく全行を確かめる。空欄は今までどおり ONE_TIME(都度)
    const statusErrors = allLines.slice(1).flatMap((cols, i) => {
      const id = readCsvCell(cols, idxId) ?? "";
      if (id === "" || id === "id") return [];
      const rowNo = lineNos[i + 1];
      const requestTypeErrors =
        readCsvDocumentCode(readCsvCell(cols, idxRequestType), PURCHASE_REQUISITION_CATEGORIES) === null
          ? [`${rowNo}行目: 購買区分(requestType)は ONE_TIME(都度)・PERIODIC(定期)・PREPAYMENT(前払)のどれかで入力してください`]
          : [];
      return [
        ...csvDocumentHeaderErrors({ rowNo, status: readCsvCell(cols, idxStatus), dates: [] }),
        ...requestTypeErrors,
      ];
    });
    if (statusErrors.length > 0) throw new BadRequestError(statusErrors.join("\n"));

    // TSK-023: 承認機能が有効な間は、伝票は下書きで取り込む。既存の行は下書きのものだけ上書きでき、
    // それ以外があれば行ごとの誤りを返し、1件も書き込まない(書き込みの前に既存の状態をまとめて読む)
    const approvalEnabled = await isPurchaseRequisitionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    if (approvalEnabled) {
      const csvRows = allLines.slice(1).flatMap((cols, index) => {
        const id = cols.length > idxId && cols[idxId] ? cols[idxId].trim() : "";
        const rawDept = idxDept !== -1 && cols[idxDept] ? cols[idxDept].trim() : "";
        return id && id !== "id" && rawDept && !blankDeptDocs.has(id) && !blankPartnerDocs.has(id)
          ? [{ rowNo: index + 2, key: id }]
          : [];
      });
      const existingStatusByKey = new Map<string, string | null>();
      for (const row of await this.repo.findRequisitionStatusesByIds(csvRows.map((r) => r.key))) {
        existingStatusByKey.set(row.id, row.status);
      }
      const errors = collectCsvOverwriteErrors({
        rows: csvRows,
        existingStatusByKey,
        overwritableStatuses: ["DRAFT"],
        label: "購買申請",
      });
      if (errors.length > 0) throw new BadRequestError(errors.join("\n"));
    }

    let count = 0;
    const clearedIds = new Set<string>();
    const skippedIds = new Set<string>();
    const unresolvedDepartments = new Set<string>();
    const deptCache = new Map<string, string | null>();
    // 購買申請IDごとの明細の並び順。CSVの行順をそのままsortOrderへ反映する
    // (明細取得がsortOrder昇順で読むため、0固定だと複数明細の並びが不定になる)
    const nextSortOrderByRequestId = new Map<string, number>();

    // BUG-049: ここから commit() までの DB への書き込みは記録だけして、1回の batch で書き込む(途中で失敗した時に半端に残らないように)
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    for (const cols of allLines.slice(1)) {
      if (cols.length <= idxId || !cols[idxId]) continue;
      const id = cols[idxId].trim();
      const rawDept =
        idxDept !== -1 && cols[idxDept] ? cols[idxDept].trim() : "";
      if (!id || id === "id" || !rawDept || blankDeptDocs.has(id) || blankPartnerDocs.has(id)) continue;
      if (skippedIds.has(id)) continue;

      const getCellVal = (idx: number) => readCsvCell(cols, idx);

      if (!clearedIds.has(id)) {
        // departmentSurrogateId列は「部署コード(departments.id)」「surrogateId」の
        // どちらで渡されても解決できるようにする(CSV作成時にsurrogateIdを事前調査する
        // 手間をなくすための後方互換つき変換)
        let resolvedDept = deptCache.get(rawDept);
        if (resolvedDept === undefined) {
          resolvedDept = await this.repo.resolveDepartmentSurrogateId(rawDept);
          deptCache.set(rawDept, resolvedDept);
        }
        if (!resolvedDept) {
          skippedIds.add(id);
          unresolvedDepartments.add(rawDept);
          continue;
        }

        await tx.repo.deleteRequisitionItems(id);
        clearedIds.add(id);

        const rawTotal = getCellVal(idxTotalAmount);
        const rawTax = getCellVal(idxTaxAmount);
        const rawStatus = getCellVal(idxStatus);
        const rawRequestType = getCellVal(idxRequestType);
        const rawPartnerInputType = getCellVal(idxPartnerInputType);
        const applicantId = getCellVal(idxApplicant) || opId;

        await tx.repo.upsertRequisitionFromCsv({
          id,
          title: getCellVal(idxTitle) || "",
          departmentSurrogateId: resolvedDept,
          applicantId,
          inputPersonEmployeeNumber: getCellVal(idxInputPerson) || opId,
          // TSK-029: 空欄は ONE_TIME(都度)。値は事前の確認で許可値に限られている(大文字小文字の違いは大文字にそろえる)
          requestType: readCsvDocumentCode(rawRequestType, PURCHASE_REQUISITION_CATEGORIES)?.value ?? "ONE_TIME",
          // TSK-023: 承認機能が有効な間は、CSV の状態を使わず下書きで取り込む
          status: approvalEnabled ? "DRAFT" : (readCsvDocumentCode(rawStatus, CSV_DOCUMENT_STATUSES)?.value ?? "DRAFT"),
          partnerId: getCellVal(idxPartnerId),
          partnerName: getCellVal(idxPartnerName),
          partnerInputType: rawPartnerInputType === "DIRECT" ? "DIRECT" : "MASTER",
          projectId: getCellVal(idxProjectId),
          totalAmount: rawTotal ? Number(rawTotal) : 0,
          taxAmount: rawTax ? Number(rawTax) : 0,
          memo: getCellVal(idxMemo),
          createdBy: opId,
          createdAt: new Date(),
          updatedBy: opId,
          updatedAt: new Date(),
        });
      }

      const itemId = getCellVal(idxItemId);
      if (itemId) {
        const rawQty = getCellVal(idxQuantity);
        const rawPrice = getCellVal(idxUnitPrice);
        const rawInputType = getCellVal(idxInputType);

        const sortOrder = nextSortOrderByRequestId.get(id) ?? 0;
        nextSortOrderByRequestId.set(id, sortOrder + 1);

        await tx.repo.insertRequisitionItem(
          buildPurchaseRequisitionItemInsertRow(
            {
              itemId,
              itemName: getCellVal(idxItemName),
              inputType: rawInputType === "DIRECT" ? "DIRECT" : "MASTER",
              quantity: parseCsvQuantity(rawQty, 1),
              estimatedUnitPrice: rawPrice ? Number(rawPrice) : 0,
              unitCode: getCellVal(idxUnitCode),
              taxCategoryCode: getCellVal(idxTaxCategoryCode),
              memo: getCellVal(idxItemMemo),
            },
            id,
            sortOrder,
          ),
        );
      }
      count++;
    }
    await tx.commit();

    this.scope.recordAudit("BULK_IMPORT_PURCHASE_REQUISITIONS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
      skippedCount: new Set([...skippedIds, ...blankDeptDocs.keys(), ...blankPartnerDocs.keys()]).size,
      unresolvedDepartments: Array.from(unresolvedDepartments),
    });

    const skippedNote =
      unresolvedDepartments.size > 0
        ? `(部署コード解決不可のため ${skippedIds.size} 件をスキップ: ${Array.from(unresolvedDepartments).join(", ")})`
        : "";

    // 部署が空・取引先が空の伝票の報告(伝票ごとに行番号と伝票ID)
    const blankNotice = [
      csvSkippedDocumentsNotice("部署が空", blankDeptDocs),
      csvSkippedDocumentsNotice("取引先が空", blankPartnerDocs),
    ]
      .filter((notice) => notice !== "")
      .join("。");

    if (approvalEnabled) {
      return {
        success: true,
        message: appendCsvNotice(`${csvApprovalImportMessage(clearedIds.size, "draft")}${skippedNote}`, blankNotice),
      };
    }
    return {
      success: true,
      message: appendCsvNotice(
        `CSVから ${clearedIds.size} 件の購買申請データ(総明細行数: ${count}行)をインポート・完全同期しました${skippedNote}`,
        blankNotice,
      ),
    };
  }
}
