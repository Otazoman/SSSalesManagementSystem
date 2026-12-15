import { ProductsRepository } from "./products.repository";
import {
  RegisterProductInput,
  UpdateProductInput,
  SearchProductsQuery,
} from "./products.schema";
import {
  withBom,
  buildCsvContent,
  CRLF,
  csvField,
} from "../../../platform/csv/csv-writer";
import { parseCsv } from "../../../platform/csv/csv-parser";
import {
  BadRequestError,
  NotFoundError,
  findDuplicatePrimaryKey,
  isForeignKeyConstraintError,
  isHttpError,
} from "../../../platform/http/http-error";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { determineProductInitialStatus } from "../../../workflow-engine/settings";
import { generateUniqueMasterCode } from "../../../platform/id/resolve-master-id";
import { SortQuery } from "../../../platform/http/sort";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { csvStatusErrorMessage, readCsvStatus } from "../../../platform/csv/csv-status";
import { readCsvNonNegativeAmount } from "../../../platform/csv/csv-amount";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";
import {
  collectCsvOverwriteErrors,
  findApprovalHistoryBlockedTargetIds,
  findPendingApprovalTargetIds,
} from "../../../platform/csv/csv-approval-import";
import { assertCsvRowLimit } from "../../../platform/csv/csv-writer";

const RESOURCE_KEY = "master_products";

// 品目の CSV の状態の列で受け付ける値(画面の選択肢・DB の status と同じ3つ)
const PRODUCT_CSV_STATUSES = ["active", "temporary", "suspended"];

export class ProductsService {
  // scope(リクエストの入れ物)はルーターから、コンストラクタで受け取る(19-07 案B・19-08 案C。段階D で全 service を統一)
  constructor(
    private readonly repo: ProductsRepository,
    private readonly scope: RequestScope,
  ) {}

  async searchProducts(query: SearchProductsQuery, sort?: SortQuery) {
    return await this.repo.searchProducts(query, sort);
  }

  /** 品目コードの一括取得(一覧と同じ形)。件数の上限は route で検査する */
  async findProductsByIds(ids: string[]) {
    return await this.repo.findByIds(ids);
  }

  /** 読み取り(スキャン)の照合。有効な品目だけ。見つからなければ null */
  async findActiveProductByScanCode(code: string) {
    return await this.repo.findActiveByScanCode(code);
  }

  async searchProductsPage(
    query: SearchProductsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.searchProductsPage(query, params, sort),
      this.repo.countProducts(query),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async registerProduct(
    input: RegisterProductInput,
  ) {
    const opId = await this.scope.operatorId();
    const now = new Date();
    // マスタコード自動採番: コード未入力時のみmaster_code_formatsの設定に基づき自動採番する
    const newItemId =
      input.id?.trim() ||
      (await generateUniqueMasterCode(this.scope.env, "products", (id) =>
        this.repo.findProductById(id).then((r) => !!r),
      ));

    const existing = await this.repo.findProductById(newItemId);
    if (existing) {
      throw new BadRequestError(
        `品目コード「${newItemId}」は既に登録されています`,
      );
    }

    // 承認機能展開: 以前は新規登録時のstatusを常に"temporary"固定していたが、
    // 他マスタと同じく会社設定のワークフロー有効フラグに従って決定するよう変更
    // (フロント側が承認申請時に明示的にstatus="temporary"を送ってくる場合はそちらを優先する)
    const status =
      input.status || (await determineProductInitialStatus(this.scope.env.COMPANY_SETTINGS));
    await this.repo.createProduct({ ...input, id: newItemId }, opId, now, status);

    this.scope.recordAudit("CREATE_PRODUCT", RESOURCE_KEY, newItemId, null, {
      name: input.name.trim(),
    });

    return { id: newItemId, name: input.name };
  }

  async updateProduct(
    id: string,
    input: UpdateProductInput,
  ) {
    const opId = await this.scope.operatorId();
    const now = new Date();

    const existing = await this.repo.findProductById(id);
    if (!existing) {
      throw new NotFoundError("対象レコードが見つかりません");
    }

    await this.repo.updateProduct(id, input, opId, now, this.scope.env.PRODUCTS_BUCKET);

    this.scope.recordAudit("UPDATE_PRODUCT", RESOURCE_KEY, id, null, {
      name: input.name.trim(),
    });
  }

  async suspendProduct(id: string) {
    const opId = await this.scope.operatorId();
    await this.repo.suspendProduct(id, opId);

    this.scope.recordAudit("SUSPEND_PRODUCT", RESOURCE_KEY, id, null, null);
  }

  async deleteProduct(id: string) {
    const existing = await this.repo.findProductById(id);
    if (!existing) {
      throw new NotFoundError("対象の品目が見つかりません");
    }
    if (existing.status !== "suspended") {
      throw new BadRequestError(
        "削除拒否: 無効化状態の品目のみ物理削除できます",
      );
    }
    await this.repo.deleteProduct(id, this.scope.env.PRODUCTS_BUCKET);
  }

  // ファイル配信処理(DB経由: itemId + attachmentId から添付ファイルレコードを引いてR2から配信)
  async getFile(itemId: string, attachmentId: string, bucket: R2Bucket) {
    const attachment = await this.repo.findAttachmentByIdAndItemId(
      attachmentId,
      itemId,
    );
    if (!attachment) return null;

    if (attachment.storageType !== "R2" || !attachment.attachmentR2Path) {
      if (attachment.externalUrl) {
        return { type: "redirect" as const, url: attachment.externalUrl };
      }
      return null;
    }

    const object = await bucket.get(attachment.attachmentR2Path);
    if (!object) return null;

    const headers: Record<string, string> = {};
    const contentType =
      object.httpMetadata?.contentType || "application/octet-stream";
    headers["content-type"] = contentType;
    if (object.httpEtag) headers["etag"] = object.httpEtag;

    const isImage =
      contentType.startsWith("image/") ||
      attachment.fileName.match(/\.(jpg|jpeg|png|gif|webp)$/i);
    headers["content-disposition"] = isImage
      ? "inline"
      : `attachment; filename="${encodeURIComponent(attachment.fileName)}"`;

    return { type: "stream" as const, body: object.body, headers };
  }

  async exportCsv(query: SearchProductsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const items = assertCsvRowLimit(await this.repo.getAllProductsForExport(query));
    const header = [
      "id",
      "name",
      "isPurchased",
      "isSales",
      "isService",
      "baseUnitCode",
      "taxCategoryCode", // ▼ 追加
      "productBarcode",
      "accountCode",
      "supplierId",
      "supplierPartNumber",
      "memo",
      "standardSalesPrice",
      "standardPurchasePrice",
    ];

    const csvRows = items.map((item) => {
      return [
        csvField(item.id || ""),
        csvField(item.name || ""),
        item.isPurchased ? "true" : "false",
        item.isSales ? "true" : "false",
        item.isService ? "true" : "false",
        csvField(item.baseUnitCode || "pcs"),
        csvField(item.taxCategoryCode || "TAX_10"), // ▼ 追加
        csvField(item.productBarcode || ""),
        csvField(item.accountCode || ""),
        csvField(item.supplierId || ""),
        csvField(item.supplierPartNumber || ""),
        csvField(item.memo || ""),
        item.standardSalesPrice,
        item.standardPurchasePrice,
      ].join(",");
    });

    return withBom(buildCsvContent(header, csvRows, CRLF));
  }

  // 注意: c は残す。Content-Type の判定と JSON・text の本文読み取りは RequestScope に無いため(multipart は scope.readFormData)
  /** 承認機能が有効か(有効な間の CSV 取込は、新規の状態を仮登録で書く。完了メッセージも変わる) */
  async isApprovalImportEnabled(): Promise<boolean> {
    return (await determineProductInitialStatus(this.scope.env.COMPANY_SETTINGS)) === "temporary";
  }

  async importCsv(c: AppContext) {
    // TSK-023: 承認機能が有効な間は、新規の品目を仮登録で書く(CSV の状態は無いため、既存の状態は変えない)。
    // 既存の品目は、仮登録のままで承認申請中でない行だけ上書きできる(それ以外は行ごとの誤りにして何も書かない)
    const approvalOn = await this.isApprovalImportEnabled();
    const opId = await this.scope.operatorId();
    const now = new Date();
    let csvData = "";

    const contentType = c.req.header("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await this.scope.readFormData();
      const file = formData.get("file");
      if (file && file instanceof File) csvData = await file.text();
    } else if (contentType.includes("application/json")) {
      const body = await c.req.json();
      csvData = body.csvData || "";
    } else {
      csvData = await c.req.text();
    }

    if (!csvData || typeof csvData !== "string" || csvData.trim() === "") {
      throw new BadRequestError("CSVデータが空か不正です");
    }

    const allRows = parseCsv(csvData);
    if (allRows.length <= 1) {
      throw new BadRequestError("CSVにデータ行が含まれていません");
    }

    const header = allRows[0].map((h) => h.trim());
    const idxId = header.indexOf("id");
    const idxName = header.indexOf("name");
    const idxPurchased = header.indexOf("isPurchased");
    const idxSales = header.indexOf("isSales");
    const idxService = header.indexOf("isService");
    const idxUnit = header.indexOf("baseUnitCode");
    const idxTax = header.indexOf("taxCategoryCode"); // ▼ 追加
    const idxBarcode = header.indexOf("productBarcode");
    const idxAccount = header.indexOf("accountCode");
    const idxSupplier = header.indexOf("supplierId");
    const idxSupplierPart = header.indexOf("supplierPartNumber");
    const idxMemo = header.indexOf("memo");
    const idxSalesPrice = header.indexOf("standardSalesPrice");
    const idxPurchasePrice = header.indexOf("standardPurchasePrice");
    // status 列は任意。空欄・列なしは、新規は有効(active)、既存は今の状態のまま(従来どおり)
    const idxStatus = header.indexOf("status");

    if (idxId === -1 || idxName === -1) {
      throw new BadRequestError("CSVに必要な列(id, name)がありません");
    }

    let count = 0;
    let currentProcessingId = "UNKNOWN";
    let missingReference = false;
    // BUG-039 と同じ方針: 1行でも誤りがあれば何も書き込まない(行番号はファイル上の行)。
    // TSK-029: 状態・税区分・基本単位・標準単価の誤りを、行ごとに全部まとめて返す
    const rowErrors: string[] = [];

    try {
      // TSK-016: 仕入先の取引先はまとめて読み、書き込みは記録だけして最後に1回の batch で書き込む
      // (D1 を使う回数を行数によらず一定にし、途中で失敗しても半端に残らない)
      const supplierIds =
        idxSupplier === -1 ? [] : allRows.slice(1).map((cols) => cols[idxSupplier]).filter((id): id is string => !!id);
      const existingPartnerIds = await this.repo.findExistingPartnerIds(supplierIds);
      // TSK-029: 税区分・基本単位が登録されているかは、CSV に出てくるコードをまとめて1回ずつ読む(行ごとには読まない)
      const csvDataRows = allRows.slice(1);
      const existingTaxCodes = await this.repo.findExistingTaxCategoryCodes(
        idxTax === -1 ? [] : csvDataRows.map((cols) => (cols[idxTax] ?? "").trim()).filter((code) => code !== ""),
      );
      const existingUnitCodes = await this.repo.findExistingUnitCodes(
        idxUnit === -1 ? [] : csvDataRows.map((cols) => (cols[idxUnit] ?? "").trim()).filter((code) => code !== ""),
      );
      const tx = recordWritesForBatch(this.repo, this.scope.db);
      const rowsToImport = [];
      for (const [index, cols] of csvDataRows.entries()) {
        const rawId = cols[idxId];
        const rawName = cols[idxName];

        if (!rawId || !rawName) continue;
        currentProcessingId = rawId;
        const rowNo = index + 2;

        const parsedStatus = readCsvStatus(idxStatus !== -1 ? cols[idxStatus] : null, PRODUCT_CSV_STATUSES);
        if (!parsedStatus) rowErrors.push(csvStatusErrorMessage(rowNo, PRODUCT_CSV_STATUSES));

        // TSK-029: 税区分・基本単位は必須(空なら既定値を入れず誤り)。登録されていないコードも誤り
        const taxCategoryCode = idxTax !== -1 ? (cols[idxTax] ?? "").trim() : "";
        if (!taxCategoryCode) rowErrors.push(`${rowNo}行目: 消費税区分(taxCategoryCode)を入力してください`);
        else if (!existingTaxCodes.has(taxCategoryCode)) rowErrors.push(`${rowNo}行目: 消費税区分「${taxCategoryCode}」は登録されていません`);
        const baseUnitCode = idxUnit !== -1 ? (cols[idxUnit] ?? "").trim() : "";
        if (!baseUnitCode) rowErrors.push(`${rowNo}行目: 基本単位(baseUnitCode)を入力してください`);
        else if (!existingUnitCodes.has(baseUnitCode)) rowErrors.push(`${rowNo}行目: 基本単位「${baseUnitCode}」は登録されていません`);

        // TSK-029: 標準単価は空なら null(既存の単価は変えない。新規は0円)。数字でない・負の数は誤り
        const salesPrice = readCsvNonNegativeAmount(idxSalesPrice !== -1 ? cols[idxSalesPrice] : null);
        if (!salesPrice) rowErrors.push(`${rowNo}行目: 標準販売単価(standardSalesPrice)は0以上の数字で入力してください`);
        const purchasePrice = readCsvNonNegativeAmount(idxPurchasePrice !== -1 ? cols[idxPurchasePrice] : null);
        if (!purchasePrice) rowErrors.push(`${rowNo}行目: 標準仕入単価(standardPurchasePrice)は0以上の数字で入力してください`);

        const row = {
          rowNo,
          // 承認 ON の間は、CSV の状態によらず仮登録(temporary)で書く。空欄は null(新規は active、既存は今の状態のまま)
          status: approvalOn ? "temporary" : (parsedStatus?.status ?? null),
          id: rawId,
          name: rawName,
          isPurchased:
            idxPurchased !== -1
              ? cols[idxPurchased]?.toLowerCase() === "true" ||
                cols[idxPurchased] === "1"
              : true,
          isSales:
            idxSales !== -1
              ? cols[idxSales]?.toLowerCase() === "true" ||
                cols[idxSales] === "1"
              : true,
          isService:
            idxService !== -1
              ? cols[idxService]?.toLowerCase() === "true" ||
                cols[idxService] === "1"
              : false,
          baseUnitCode,
          taxCategoryCode,
          productBarcode:
            idxBarcode !== -1 && cols[idxBarcode] ? cols[idxBarcode] : null,
          accountCode:
            idxAccount !== -1 &&
            cols[idxAccount] &&
            cols[idxAccount] !== "" &&
            cols[idxAccount] !== "null"
              ? cols[idxAccount]
              : null,
          supplierId:
            idxSupplier !== -1 && cols[idxSupplier] ? cols[idxSupplier] : null,
          supplierPartNumber:
            idxSupplierPart !== -1 && cols[idxSupplierPart]
              ? cols[idxSupplierPart]
              : null,
          memo: idxMemo !== -1 && cols[idxMemo] ? cols[idxMemo] : null,
          // null は空欄(既存の単価は変えない。新規は0円で作る)
          salesPriceVal: salesPrice?.value ?? null,
          purchasePriceVal: purchasePrice?.value ?? null,
        };

        rowsToImport.push(row);
      }

      if (rowErrors.length > 0) throw new BadRequestError(rowErrors.join("\n"));

      if (approvalOn) {
        // 承認機能が有効: 既存の品目が上書きできるかを確かめる(1件も書かない)
        const ids = rowsToImport.map((row) => row.id);
        const existingStatusByKey = await this.repo.findExistingStatusByIds(ids);
        const pendingIds = await findPendingApprovalTargetIds(
          this.scope.db,
          "master_products",
          ids.filter((id) => existingStatusByKey.has(id)),
        );
        const approvedIds = await findApprovalHistoryBlockedTargetIds(
          this.scope.db,
          "master_products",
          ids.filter((id) => existingStatusByKey.has(id)),
        );
        const overwriteErrors = collectCsvOverwriteErrors({
          rows: rowsToImport.map((row) => ({ rowNo: row.rowNo, key: row.id })),
          existingStatusByKey,
          overwritableStatuses: ["temporary"],
          pendingKeys: pendingIds,
approvedHistoryKeys: approvedIds,
          label: "品目コード",
        });
        if (overwriteErrors.length > 0) throw new BadRequestError(overwriteErrors.join("\n"));
      }

      // まとめて書き込むと、失敗してもどの行かは分からないため、基本単位・勘定科目が登録されているかを書き込む前に確かめ、
      // 登録されていない行は、以前(1行ずつ書き込んで外部キーの制約で失敗した時)と同じ案内文で止める
      const existingAccountCodes = await this.repo.findExistingAccountCodes(
        rowsToImport.map((row) => row.accountCode).filter((code): code is string => !!code),
      );
      for (const row of rowsToImport) {
        currentProcessingId = row.id;
        if (!existingUnitCodes.has(row.baseUnitCode) || (row.accountCode && !existingAccountCodes.has(row.accountCode))) {
          missingReference = true;
          throw new Error("参照先のマスタが登録されていません");
        }
        await tx.repo.importProductRow(row, opId, now, existingPartnerIds);
        count++;
      }
      currentProcessingId = "UNKNOWN";
      await tx.commit();
    } catch (err) {
      // 仕入先コードが無いなど、理由が分かっている業務エラーはそのまま画面に伝える
      if (isHttpError(err)) throw err;
      // BUG-133: 番号の同時の保存で重なった時は、下の案内文に変えず respondError で 409 にする
      if (findDuplicatePrimaryKey(err) !== null) throw err;
      console.error("D1 SQLite Database Error Details:", err);
      const errStr = String(err).toLowerCase();
      let friendlyMessage = `インポート失敗(対象コード: ${currentProcessingId}): データの形式が正しくないか、パースに失敗しました。`;
      if (missingReference || isForeignKeyConstraintError(err) || errStr.includes("no such table")) {
        friendlyMessage = `【マスタ同期エラー】品目コード [${currentProcessingId}] の登録でエラーが発生しました。DBスキーマの同期を確認するか、CSVで指定されている「基本単位(baseUnitCode)」「消費税区分(taxCategoryCode)」「勘定科目(accountCode)」または「仕入先コード(supplierId)」が登録されているか確認してください。`;
      }
      throw new BadRequestError(friendlyMessage);
    }

    this.scope.recordAudit("BULK_IMPORT_PRODUCTS_CSV", RESOURCE_KEY, "BULK_OPERATION", null, {
      processedCount: count,
    });

    return count;
  }
}
