import { purchaseOrderAdvanceWarning } from "../../../platform/documents/advance-settlement";
import { Context } from "hono";
import * as v from "valibot";
import { Env } from "../../../types/env";
import { ReceiptsRepository } from "./receipts.repository";
import { ShipmentsRepository } from "../shipments/shipments.repository";
import { CreateReceiptInput, GetReceiptsQuery, createReceiptSchema } from "./receipts.schema";
import { parseCsv } from "../../../platform/csv/csv-parser";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { StocksService } from "../stocks/stocks.service";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { ReceiptInstructionsRepository } from "../receipt-instructions/receipt-instructions.repository";
import { PurchaseOrderRepository } from "../../purchase/orders/purchase-order.repository";
import { PurchaseOrderReceiptService } from "../../purchase/orders/purchase-order-receipt.service";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { loadItemsById, loadWarehousesById, loadLocationsById, loadAccountsByCode } from "../../../platform/inventory/line-lookups";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import {
  isReceivingWorkflowGloballyEnabled,
  isReceivingResultWorkflowGloballyEnabled,
} from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { SortQuery } from "../../../platform/http/sort";
import { assertTransferReceiptLine, assignTransferItemsToReceiptLines, recalculateTransfersOfReceipt } from "../transfers/transfers.ledger";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { INVENTORY_FLOW_TARGETS } from "../../../workflow-engine/target-adapters/inventory-stock.adapter";

const RESOURCE_KEY = "inventory_stock";

export class ReceiptsService {
  constructor(private repo: ReceiptsRepository) {}

  async listReceipts(
    searchParams: GetReceiptsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findHeadersPage(searchParams, params, sort),
      this.repo.countHeaders(searchParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  async getReceiptDetail(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の入庫が見つかりません");
    const items = await this.repo.findItemsByHeaderId(id);
    // 検収書発行: 発行済みPDF(複数バージョン管理)の一覧もあわせて返す
    const attachments = await this.repo.findAttachmentsByReceiptId(id);
    return { header, items, attachments };
  }

  // 入出庫履歴一覧のCSV出力(検索条件に一致する全件、1行1明細のフラット形式)
  async generateCsv(searchParams: GetReceiptsQuery) {
    const rows = await this.repo.findAllForCsv(searchParams);
    const headers = [
      "headerId",
      "receivedDate",
      "supplierInvoiceNumber",
      "status",
      "memo",
      "createdBy",
      "createdAt",
      "itemId",
      "warehouseId",
      "locationId",
      "lotNumber",
      "quantity",
      "accountCode",
      "inspectionStatus",
      "partnerId",
      "receiptInstructionId",
    ];
    const csvRows = rows.map((r: any) =>
      [
        csvField(r.headerId),
        csvField(r.receivedDate ? new Date(r.receivedDate).toISOString().slice(0, 10) : ""),
        csvField(r.supplierInvoiceNumber),
        csvField(r.status),
        csvField(r.headerMemo),
        csvField(r.createdBy),
        csvField(r.createdAt ? new Date(r.createdAt).toISOString() : ""),
        csvField(r.itemId),
        csvField(r.warehouseId),
        csvField(r.locationId),
        csvField(r.lotNumber),
        csvField(r.receivedQuantity),
        csvField(r.accountCode),
        csvField(r.inspectionStatus),
        csvField(r.partnerId),
        csvField(r.receiptInstructionId),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, csvRows));
  }

  // CSV一括登録: generateCsv()が出力した形式をそのまま再取込できるようにするため、
  // headerId列があればそれでグルーピングして複数入庫として登録する(1つのCSVエクスポートに
  // 含まれる複数件の入庫履歴を、そのまま再インポートすると同じ件数の入庫として復元される)。
  // headerId列が無い手作成CSV(単純な一括登録用)の場合は、ファイル全体を1件の入庫として扱う
  // (ヘッダー項目は先頭明細行の値を使う)。既存のcreateReceipt()をそのまま呼ぶことで、
  // 商品/倉庫/ロケーション検証・承認要否判定・在庫反映等のロジックを再利用する
  async bulkImportCsv(c: Context<{ Bindings: Env }>, csvData: string) {
    // TSK-016: 承認機能が有効な間は、CSV からは取り込まない(画面も取込のボタンを押せなくしている。
    // 伝票ごとに承認の申請を作ると、D1 を使う回数が伝票の数だけ増えるため。入金消込の取込(REQ-018)と同じ)
    if (
      (await isReceivingWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) ||
      (await isReceivingResultWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS))
    ) {
      throw new BadRequestError("入庫・入荷実績の承認機能が有効なため、CSV からは取り込めません。画面から1件ずつ登録して承認を申請してください");
    }
    const allRows = parseCsv(csvData);
    if (allRows.length <= 1) {
      throw new BadRequestError("CSVにデータ行が含まれていません");
    }

    const header = allRows[0].map((h) => h.trim());
    const idxHeaderId = header.indexOf("headerId");
    const idxReceivedDate = header.indexOf("receivedDate");
    const idxSupplierInvoiceNumber = header.indexOf("supplierInvoiceNumber");
    const idxMemo = header.indexOf("memo");
    const idxItemId = header.indexOf("itemId");
    const idxWarehouseId = header.indexOf("warehouseId");
    const idxLocationId = header.indexOf("locationId");
    const idxLotNumber = header.indexOf("lotNumber");
    const idxQuantity = header.indexOf("quantity");
    const idxAccountCode = header.indexOf("accountCode");
    const idxInspectionStatus = header.indexOf("inspectionStatus");
    const idxPartnerId = header.indexOf("partnerId");
    const idxReceiptInstructionId = header.indexOf("receiptInstructionId");

    if (
      idxReceivedDate === -1 ||
      idxItemId === -1 ||
      idxWarehouseId === -1 ||
      idxLocationId === -1 ||
      idxQuantity === -1
    ) {
      throw new BadRequestError(
        "CSVに必要な列(receivedDate, itemId, warehouseId, locationId, quantity)がありません",
      );
    }

    const dataRows = allRows.slice(1);
    const groups = new Map<string, string[][]>();
    dataRows.forEach((cols, index) => {
      const groupKey = idxHeaderId !== -1 ? cols[idxHeaderId] || `__row${index}` : "__single__";
      const group = groups.get(groupKey);
      if (group) group.push(cols);
      else groups.set(groupKey, [cols]);
    });

    let importedCount = 0;
    let lastHeaderId = "";
    for (const rows of groups.values()) {
      const items = rows.map((cols) => ({
        itemId: cols[idxItemId],
        warehouseId: cols[idxWarehouseId],
        locationId: cols[idxLocationId],
        lotNumber: idxLotNumber !== -1 ? cols[idxLotNumber] || "NONE" : "NONE",
        quantity: Number(cols[idxQuantity]),
        accountCode: idxAccountCode !== -1 ? cols[idxAccountCode] || null : null,
        inspectionStatus:
          idxInspectionStatus !== -1 ? cols[idxInspectionStatus] || "PASSED" : "PASSED",
      }));

      const input = v.parse(createReceiptSchema, {
        receivedDate: rows[0][idxReceivedDate],
        supplierInvoiceNumber:
          idxSupplierInvoiceNumber !== -1 ? rows[0][idxSupplierInvoiceNumber] || null : null,
        memo: idxMemo !== -1 ? rows[0][idxMemo] || null : null,
        items,
        partnerId: idxPartnerId !== -1 ? rows[0][idxPartnerId] || null : null,
        receiptInstructionId:
          idxReceiptInstructionId !== -1 ? rows[0][idxReceiptInstructionId] || null : null,
      });

      const result = await this.createReceipt(c, input);
      importedCount += 1;
      lastHeaderId = result.headerId;
    }

    return {
      success: true,
      message: `CSVから ${importedCount} 件の入庫を登録しました`,
      headerId: lastHeaderId,
    };
  }

  // createReceipt/resubmitReceiptの両方から呼ぶ共通の明細検証+勘定科目解決ロジック。
  // Item6 Phase6-4: 明細の倉庫種別(INTERNAL/EXTERNAL)もあわせて返し、呼び出し元が
  // 参照する承認フラグ(自社入庫承認 or 外部倉庫入荷実績反映承認)を選べるようにする。
  // 1伝票内で倉庫種別が混在すると承認フラグの判定が一意にできないため、混在時はエラーとする。
  private async validateAndResolveItems(c: Context<{ Bindings: Env }>, input: CreateReceiptInput) {
    const warehousesRepo = new WarehousesRepository(c.env.DB);

    if (input.partnerId) {
      const partnersRepo = new PartnersRepository(c.env.DB);
      const partner = await partnersRepo.findById(input.partnerId);
      if (!partner) throw new NotFoundError(`取引先が見つかりません: ${input.partnerId}`);
    }

    // 新規要望(2026-09-23): 倉庫間移動。仕入先と移動元倉庫は同時に指定できない(仕入元が
    // 一意に決まらなくなるため)
    if (input.partnerId && input.sourceWarehouseId) {
      throw new BadRequestError("仕入先と移動元倉庫は同時に指定できません");
    }
    if (input.sourceWarehouseId) {
      const sourceWarehouse = await warehousesRepo.findById(input.sourceWarehouseId);
      if (!sourceWarehouse) {
        throw new NotFoundError(`移動元倉庫が見つかりません: ${input.sourceWarehouseId}`);
      }
    }

    // 入荷指示を指定した場合、発行済み(APPROVED/PARTIALLY_FULFILLED)の指示であることを検証し、
    // partnerId未指定なら指示側の仕入先を自動コピーする(明細内容の一致までは強制しない)
    let effectivePartnerId = input.partnerId || null;
    // BUG-071: 発注から作った入荷指示から入庫する場合、入庫の発注は入荷指示の発注にする(未指定の場合)
    let effectiveOrderId = input.orderId || null;
    if (input.receiptInstructionId) {
      const db = createDb(c.env.DB);
      const instructionsRepo = ReceiptInstructionsRepository.fromDb(db);
      const instruction = await instructionsRepo.findHeaderById(input.receiptInstructionId);
      if (!instruction) {
        throw new NotFoundError(`入荷指示が見つかりません: ${input.receiptInstructionId}`);
      }
      if (instruction.status !== "APPROVED" && instruction.status !== "PARTIALLY_FULFILLED") {
        throw new BadRequestError(
          `入荷指示[${input.receiptInstructionId}]は発行済み状態ではないため実績を紐づけられません(現在の状態: ${instruction.status})`,
        );
      }
      if (!effectivePartnerId) {
        effectivePartnerId = instruction.partnerId;
      }
      if (!effectiveOrderId && instruction.orderId) {
        effectiveOrderId = instruction.orderId;
      }
    }

    // BUG-070: 発注を指定した場合、仕入先は発注の仕入先とする(未指定なら発注からコピーする)。
    // 仕入先が空のままだと、検収書・入庫の仕入先での検索・仕入計上の対象検収に出てこないため。
    // 仕入先・移動元倉庫と同じく、発注と移動元倉庫は同時に指定できない(BUG-078)
    if (effectiveOrderId) {
      if (input.sourceWarehouseId) {
        throw new BadRequestError("発注と移動元倉庫は同時に指定できません");
      }
      const order = await PurchaseOrderRepository.fromDb(createDb(c.env.DB)).findOrderById(effectiveOrderId);
      if (!order) throw new NotFoundError(`発注が見つかりません: ${effectiveOrderId}`);
      if (input.partnerId && input.partnerId !== order.partnerId) {
        throw new BadRequestError(
          `入庫の仕入先[${input.partnerId}]が、発注[${effectiveOrderId}]の仕入先[${order.partnerId}]と異なります`,
        );
      }
      effectivePartnerId = order.partnerId;
    }

    // Item9: 「発注から選ぶ」で紐付けた明細は、発注数量の残数量を超えていないか検証する
    // (受注→出荷指示/出庫のvalidateRemainingQuantityと同じ方針)
    const purchaseOrderReceiptService = new PurchaseOrderReceiptService(
      PurchaseOrderRepository.fromDb(createDb(c.env.DB)),
      this.repo,
    );

    // TSK-016: 品目・倉庫・ロケーション・勘定科目は、明細ごとではなく全明細の分をまとめて読む(D1 を使う回数を明細の数によらず一定にする)
    const lookupDb = createDb(c.env.DB);
    const findProduct = await loadItemsById(lookupDb, input.items.map((item) => item.itemId));
    const findWarehouse = await loadWarehousesById(lookupDb, input.items.map((item) => item.warehouseId));
    const findLocation = await loadLocationsById(lookupDb, input.items.map((item) => item.locationId));
    const findAccount = await loadAccountsByCode(
      lookupDb,
      input.items.map((item) => item.accountCode || findProduct(item.itemId)?.accountCode || "").filter((code) => code !== ""),
    );

    const resolvedItems: Array<{ id: string; accountCode: string }> = [];
    let warehouseType: string | null = null;
    for (const item of input.items) {
      if (item.orderItemId) {
        await purchaseOrderReceiptService.validateRemainingQuantity(item.orderItemId, item.quantity);
      }
      // REQ-006: 倉庫間移動の入庫は、輸送中の残りを超えないこと
      if (item.stockTransferItemId) {
        await assertTransferReceiptLine(createDb(c.env.DB), {
          stockTransferItemId: item.stockTransferItemId,
          itemId: item.itemId,
          warehouseId: item.warehouseId,
          quantity: item.quantity,
        });
      }

      const product = findProduct(item.itemId);
      if (!product) throw new NotFoundError(`品目が見つかりません: ${item.itemId}`);

      const warehouse = findWarehouse(item.warehouseId);
      if (!warehouse) throw new NotFoundError(`倉庫が見つかりません: ${item.warehouseId}`);
      if (warehouseType === null) {
        warehouseType = warehouse.warehouseType;
      } else if (warehouseType !== warehouse.warehouseType) {
        throw new BadRequestError(
          "1件の入庫内で自社倉庫と外部倉庫の明細を混在させることはできません",
        );
      }

      const location = findLocation(item.locationId);
      if (!location) throw new NotFoundError(`ロケーションが見つかりません: ${item.locationId}`);

      const accountCode = item.accountCode || product.accountCode;
      if (!accountCode) {
        throw new BadRequestError(
          `勘定科目コードを解決できません(品目:${item.itemId})。品目マスタに規定の勘定科目が未設定の場合は明示的に指定してください`,
        );
      }
      const account = findAccount(accountCode);
      if (!account) throw new NotFoundError(`勘定科目が見つかりません: ${accountCode}`);

      resolvedItems.push({ id: crypto.randomUUID(), accountCode });
    }

    // 新規要望(2026-09-23): 移動元倉庫が入庫先倉庫と同じ場合は倉庫間移動として成立しない
    if (
      input.sourceWarehouseId &&
      input.items.some((item) => item.warehouseId === input.sourceWarehouseId)
    ) {
      throw new BadRequestError("移動元倉庫が入庫先倉庫と同じです");
    }

    return {
      resolvedItems,
      warehouseType: warehouseType || "INTERNAL",
      effectivePartnerId,
      effectiveOrderId,
    };
  }

  async createReceipt(c: Context<{ Bindings: Env }>, rawInput: CreateReceiptInput) {
    const db = createDb(c.env.DB);
    // REQ-006: 倉庫間移動の入荷指示の実績なら、明細に移動の明細を付ける(輸送中の残りの確認・消し込みに使う)
    const input: CreateReceiptInput = {
      ...rawInput,
      items: await assignTransferItemsToReceiptLines(db, rawInput.receiptInstructionId, rawInput.items),
    };
    const { resolvedItems, warehouseType, effectivePartnerId, effectiveOrderId } = await this.validateAndResolveItems(
      c,
      input,
    );
    const persistedInput: CreateReceiptInput = {
      ...input,
      partnerId: effectivePartnerId,
      orderId: effectiveOrderId,
    };
    // REQ-030 手順7: 前払の発注で支払が済んでいない時は、入庫は止めずに知らせる
    const advanceWarning = await purchaseOrderAdvanceWarning(c.env.DB, effectiveOrderId);

    const operatorId = await resolveOperatorEmployeeNumber(c, db);
    const headerId = await resolveConfiguredDocumentId(
      c,
      "receipt",
      (id) => this.repo.findHeaderById(id).then((r) => !!r),
      null,
    );
    const now = new Date();

    const wfEnabled =
      warehouseType === "EXTERNAL"
        ? await isReceivingResultWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)
        : await isReceivingWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    // TSK-017: 承認の申請を作る時は、伝票の書き込みと申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、
    // 申請の無い伝票が残らないように。以前は伝票を書いてから申請を作り、作れなければ伝票を消していた)
    const workflowTx = wfEnabled ? recordWritesForBatch(this.repo) : null;
    await (workflowTx?.repo ?? this.repo).createReceipt(
      headerId,
      persistedInput,
      resolvedItems,
      "UNAPPROVED",
      operatorId,
      now,
    );

    const csv = this.buildCsv(headerId, input, resolvedItems);

    if (!wfEnabled) {
      await this.repo.updateHeaderStatus(headerId, "APPROVED");
      const stocksService = StocksService.fromDb(db);
      await stocksService.applyReceiptItems(
        input.items.map((item, i) => ({
          itemId: item.itemId,
          warehouseId: item.warehouseId,
          locationId: item.locationId,
          lotNumber: item.lotNumber || "NONE",
          accountCode: resolvedItems[i].accountCode,
          receivedQuantity: item.quantity,
          inspectionStatus: item.inspectionStatus || "PASSED",
          qrCodeKey: item.qrCodeKey,
        })),
        headerId,
        operatorId,
        now,
      );
      if (input.receiptInstructionId) {
        const instructionsRepo = ReceiptInstructionsRepository.fromDb(db);
        await instructionsRepo.recalculateFulfillment(input.receiptInstructionId);
      }
      // REQ-006: 倉庫間移動の入庫なら、移動の入庫済み数・状態を計算し直す
      await recalculateTransfersOfReceipt(db, headerId, now);

      c.executionCtx.waitUntil(
        logAuditEvent(c, "CONFIRM_STOCK_RECEIPT_DIRECT", RESOURCE_KEY, headerId, null, {
          status: "APPROVED",
        }),
      );

      return {
        success: true,
        message: ["承認機能が無効のため、入庫を確定しました", advanceWarning].filter(Boolean).join(" / "),
        headerId,
        csv,
      };
    }

    const session = await getSession(c);
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const wfResult = await WorkflowEngine.startWorkflow(workflowTx!.db, {
      targetType: "inventory_stock",
      targetId: headerId,
      applicantId: applicantUserId,
      requestType: "REGISTER",
      amount: 0,
      comment: `入庫[${headerId}]の承認申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
      flowTarget: INVENTORY_FLOW_TARGETS.RECEIPT,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx!.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `入庫[${headerId}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_STOCK_RECEIPT_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
        status: "UNAPPROVED",
      }),
    );

    return {
      success: true,
      message: ["入庫の承認を申請しました", advanceWarning].filter(Boolean).join(" / "),
      headerId,
      csv,
    };
  }

  // 修正して再提出: 差戻し(REMANDED)された入庫を、新規伝票を作らず同じheaderIdのまま
  // 内容を書き換えて再申請する。WorkflowEngine.startWorkflow()は同一targetIdの既存
  // PENDING/REMANDED申請を自動でSUPERSEDEDにする仕組みを持つため、それをそのまま利用する
  async resubmitReceipt(c: Context<{ Bindings: Env }>, headerId: string, input: CreateReceiptInput) {
    const db = createDb(c.env.DB);
    const header = await this.repo.findHeaderById(headerId);
    if (!header) throw new NotFoundError("対象の入庫が見つかりません");
    if (header.status !== "REMANDED") {
      throw new BadRequestError("差戻し状態の入庫のみ修正して再申請できます");
    }
    // REQ-005: 直送完了の入庫は、出庫と対のため修正して再提出しない(発注の画面から直送完了をやり直す)
    if (await ShipmentsRepository.fromDb(db).findHeaderByDirectReceiptId(headerId)) {
      throw new BadRequestError("直送完了の入庫は修正して再提出できません。発注の画面から直送完了をやり直してください");
    }
    // REQ-006: 倉庫間移動の入庫は、移動の明細とのつながりを保つため修正して再提出しない
    if ((await this.repo.findItemsByHeaderId(headerId)).some((item: any) => item.stockTransferItemId)) {
      throw new BadRequestError("倉庫間移動の入庫は修正して再提出できません。申請を取り下げて、倉庫間移動の画面から入庫し直してください");
    }

    const { resolvedItems, warehouseType, effectivePartnerId, effectiveOrderId } = await this.validateAndResolveItems(
      c,
      input,
    );
    const persistedInput: CreateReceiptInput = {
      ...input,
      partnerId: effectivePartnerId,
      orderId: effectiveOrderId,
    };
    const operatorId = await resolveOperatorEmployeeNumber(c, db);
    const now = new Date();

    const wfEnabled =
      warehouseType === "EXTERNAL"
        ? await isReceivingResultWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)
        : await isReceivingWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.replaceReceiptItems(headerId, persistedInput, resolvedItems, "APPROVED");
      const stocksService = StocksService.fromDb(db);
      await stocksService.applyReceiptItems(
        input.items.map((item, i) => ({
          itemId: item.itemId,
          warehouseId: item.warehouseId,
          locationId: item.locationId,
          lotNumber: item.lotNumber || "NONE",
          accountCode: resolvedItems[i].accountCode,
          receivedQuantity: item.quantity,
          inspectionStatus: item.inspectionStatus || "PASSED",
          qrCodeKey: item.qrCodeKey,
        })),
        headerId,
        operatorId,
        now,
      );

      c.executionCtx.waitUntil(
        logAuditEvent(c, "CONFIRM_STOCK_RECEIPT_DIRECT", RESOURCE_KEY, headerId, null, {
          status: "APPROVED",
        }),
      );

      return {
        success: true,
        message: "承認機能が無効のため、入庫を確定しました",
        headerId,
        csv: this.buildCsv(headerId, input, resolvedItems),
      };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo);
    await workflowTx.repo.replaceReceiptItems(headerId, persistedInput, resolvedItems, "UNAPPROVED");

    const session = await getSession(c);
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
      targetType: "inventory_stock",
      targetId: headerId,
      applicantId: applicantUserId,
      requestType: "REGISTER",
      amount: 0,
      comment: `入庫[${headerId}]の再申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `入庫[${headerId}]の再申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RESUBMIT_STOCK_RECEIPT_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
        status: "UNAPPROVED",
      }),
    );

    return {
      success: true,
      message: "入庫の再申請しました",
      headerId,
      csv: this.buildCsv(headerId, input, resolvedItems),
    };
  }

  private buildCsv(
    headerId: string,
    input: CreateReceiptInput,
    resolvedItems: Array<{ id: string; accountCode: string }>,
  ) {
    const headers = [
      "headerId",
      "itemId",
      "warehouseId",
      "locationId",
      "lotNumber",
      "accountCode",
      "quantity",
      "inspectionStatus",
    ];
    const rows = input.items.map((item, i) =>
      [
        csvField(headerId),
        csvField(item.itemId),
        csvField(item.warehouseId),
        csvField(item.locationId),
        csvField(item.lotNumber || "NONE"),
        csvField(resolvedItems[i].accountCode),
        csvField(item.quantity),
        csvField(item.inspectionStatus || "PASSED"),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, rows));
  }
}
