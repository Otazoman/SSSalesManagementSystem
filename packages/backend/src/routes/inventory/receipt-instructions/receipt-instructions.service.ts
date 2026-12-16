import { assertBulkSelectLimit, BULK_SELECT_FETCH } from "../../../platform/http/bulk-select";
import { formatJstDate } from "shared/date/jst-date";
import { purchaseOrderAdvanceWarning } from "../../../platform/documents/advance-settlement";
import {
  ReceiptInstructionsRepository,
  ResolvedReceiptInstructionItem,
} from "./receipt-instructions.repository";
import {
  CreateReceiptInstructionInput,
  GetReceiptInstructionsQuery,
} from "./receipt-instructions.schema";
import { PaginationParams, buildPaginationMeta } from "../../../platform/http/pagination";
import { buildListResponse } from "../../../platform/http/response";
import { WarehousesRepository } from "../../master/warehouses/warehouses.repository";
import { loadItemsById, loadAccountsByCode } from "../../../platform/inventory/line-lookups";
import { PartnersRepository } from "../../master/partners/partners.repository";
import { PurchaseOrderRepository } from "../../purchase/orders/purchase-order.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { finishApprovalSubmission } from "../../../workflow-engine/finish-approval-submission";
import { isReceivingInstructionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField, assertCsvRowLimit } from "../../../platform/csv/csv-writer";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { SortQuery } from "../../../platform/http/sort";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { INVENTORY_FLOW_TARGETS } from "../../../workflow-engine/target-adapters/inventory-stock.adapter";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "inventory_instructions";
const TARGET_TYPE = "inventory_instructions";

export class ReceiptInstructionsService {
  constructor(
    private repo: ReceiptInstructionsRepository,
    private scope: RequestScope,
  ) {}

  async listInstructions(
    searchParams: GetReceiptInstructionsQuery,
    params: PaginationParams,
    sort?: SortQuery,
  ) {
    const [data, total] = await Promise.all([
      this.repo.findHeadersPage(searchParams, params, sort),
      this.repo.countHeaders(searchParams),
    ]);
    return buildListResponse(data, buildPaginationMeta(params, total));
  }

  // PERF-12: 条件に合う全件(一括選択用)。一覧と同じ検索条件・既定の並び。上限を超えたら 400
  async listAllInstructions(searchParams: GetReceiptInstructionsQuery) {
    const data = assertBulkSelectLimit(await this.repo.findHeadersPage(searchParams, BULK_SELECT_FETCH));
    return { items: data };
  }

  async getInstructionDetail(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の入荷指示が見つかりません");
    const items = await this.repo.findItemsByHeaderId(id);
    const itemsWithFulfillment = await this.attachFulfillment(id, items);
    return { header, items: itemsWithFulfillment };
  }

  // 消込状況の可視化用: 明細(品目×ロット)ごとに消込済み数量・残数量を付与する
  private async attachFulfillment<
    T extends { itemId: string; lotNumber: string; instructedQuantity: number },
  >(id: string, items: T[]) {
    const fulfilled = await this.repo.getFulfilledQuantitiesByItem(id);
    const fulfilledMap = new Map(
      fulfilled.map((f) => [`${f.itemId}__${f.lotNumber}`, roundQuantity(f.fulfilledQuantity)]),
    );
    return items.map((item) => {
      const fulfilledQuantity = fulfilledMap.get(`${item.itemId}__${item.lotNumber}`) || 0;
      return {
        ...item,
        fulfilledQuantity,
        remainingQuantity: Math.max(roundQuantity(item.instructedQuantity - fulfilledQuantity), 0),
      };
    });
  }

  // Item6 Phase6-4: OTPダウンロードページでPDFと一緒に提供する指示データCSV(1指示分のみ)。
  // 一覧CSV(generateCsv)と列構成は同じだが、検索条件ではなくIDで1件に絞る
  async generateCsvForInstruction(id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の入荷指示が見つかりません");
    const items = await this.repo.findItemsByHeaderId(id);

    const headers = [
      "headerId",
      "partnerId",
      "warehouseId",
      "instructedReceiveDate",
      "status",
      "memo",
      "createdBy",
      "createdAt",
      "itemId",
      "lotNumber",
      "instructedQuantity",
      "accountCode",
    ];
    const csvRows = items.map((item) =>
      [
        csvField(id),
        csvField(header.partnerId),
        csvField(header.warehouseId),
        csvField(formatJstDate(new Date(header.instructedReceiveDate))),
        csvField(header.status),
        csvField(header.memo),
        csvField(header.createdBy),
        csvField(new Date(header.createdAt).toISOString()),
        csvField(item.itemId),
        csvField(item.lotNumber),
        csvField(item.instructedQuantity),
        csvField(item.accountCode),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, csvRows));
  }

  async generateCsv(searchParams: GetReceiptInstructionsQuery) {
    // PERF-14: 上限(10,000 行)を超えたら 400
    const rows = assertCsvRowLimit(await this.repo.findAllForCsv(searchParams));
    const headers = [
      "headerId",
      "partnerId",
      "warehouseId",
      "instructedReceiveDate",
      "status",
      "memo",
      "createdBy",
      "createdAt",
      "itemId",
      "lotNumber",
      "instructedQuantity",
      "accountCode",
    ];
    const csvRows = rows.map((r) =>
      [
        csvField(r.headerId),
        csvField(r.partnerId),
        csvField(r.warehouseId),
        csvField(
          r.instructedReceiveDate ? formatJstDate(new Date(r.instructedReceiveDate)) : "",
        ),
        csvField(r.status),
        csvField(r.headerMemo),
        csvField(r.createdBy),
        csvField(r.createdAt ? new Date(r.createdAt).toISOString() : ""),
        csvField(r.itemId),
        csvField(r.lotNumber),
        csvField(r.instructedQuantity),
        csvField(r.accountCode),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, csvRows));
  }

  private async validateAndResolveItems(
    input: CreateReceiptInstructionInput,
  ): Promise<ResolvedReceiptInstructionItem[]> {
    const warehousesRepo = new WarehousesRepository(this.scope.env.DB);
    const partnersRepo = new PartnersRepository(this.scope.env.DB);

    const partner = await partnersRepo.findById(input.partnerId);
    if (!partner) throw new NotFoundError(`取引先が見つかりません: ${input.partnerId}`);

    const warehouse = await warehousesRepo.findById(input.warehouseId);
    if (!warehouse) throw new NotFoundError(`倉庫が見つかりません: ${input.warehouseId}`);
    // REQ-010: 出荷指示と同じく、自社倉庫(INTERNAL)・外部倉庫(EXTERNAL)のどちらにも作れる。直送用の倉庫(DIRECT)は在庫を持たないため除く
    if (warehouse.warehouseType === "DIRECT") {
      throw new BadRequestError("直送用の倉庫には入荷指示を作成できません");
    }

    // BUG-071: 発注から作った入荷指示は、発注・発注明細とのつながりを記録する(入庫へ引き継ぎ、
    // 発注の入荷済数量に数えるため)。仕入先は発注の仕入先と一致させ、明細は同じ発注・同じ品目の発注明細に限る
    const orderRepo = PurchaseOrderRepository.fromDb(this.scope.db);
    if (input.orderId) {
      const order = await orderRepo.findOrderById(input.orderId);
      if (!order) throw new NotFoundError(`発注が見つかりません: ${input.orderId}`);
      if (order.partnerId !== input.partnerId) {
        throw new BadRequestError(
          `入荷指示の仕入先[${input.partnerId}]が、発注[${input.orderId}]の仕入先[${order.partnerId}]と異なります`,
        );
      }
    }

    // BUG-166: 品目・勘定科目は明細ごとではなく全明細の分をまとめて読む(D1 を使う回数を明細の数によらず一定にする)
    const findProduct = await loadItemsById(this.scope.db, input.items.map((item) => item.itemId));
    const findAccount = await loadAccountsByCode(
      this.scope.db,
      input.items.map((item) => item.accountCode || findProduct(item.itemId)?.accountCode || "").filter((code) => code !== ""),
    );

    const resolvedItems: ResolvedReceiptInstructionItem[] = [];
    for (const item of input.items) {
      const product = findProduct(item.itemId);
      if (!product) throw new NotFoundError(`品目が見つかりません: ${item.itemId}`);

      if (item.orderItemId) {
        if (!input.orderId) {
          throw new BadRequestError("発注明細を指定する場合は、発注も指定してください");
        }
        const orderItem = await orderRepo.findOrderItemById(item.orderItemId);
        if (!orderItem) throw new NotFoundError(`発注明細が見つかりません: ${item.orderItemId}`);
        if (orderItem.orderId !== input.orderId || orderItem.itemId !== item.itemId) {
          throw new BadRequestError(
            `発注明細[${item.orderItemId}]は、発注[${input.orderId}]の品目[${item.itemId}]の明細ではありません`,
          );
        }
      }

      const accountCode = item.accountCode || product.accountCode;
      if (!accountCode) {
        throw new BadRequestError(
          `勘定科目コードを解決できません(品目:${item.itemId})。品目マスタに規定の勘定科目が未設定の場合は明示的に指定してください`,
        );
      }
      const account = findAccount(accountCode);
      if (!account) throw new NotFoundError(`勘定科目が見つかりません: ${accountCode}`);

      resolvedItems.push({
        id: crypto.randomUUID(),
        itemId: item.itemId,
        lotNumber: item.lotNumber || "NONE",
        instructedQuantity: item.instructedQuantity,
        accountCode,
        memo: item.memo || null,
        orderItemId: item.orderItemId || null,
      });
    }
    return resolvedItems;
  }

  async createInstruction(input: CreateReceiptInstructionInput) {
    const db = this.scope.db;
    const resolvedItems = await this.validateAndResolveItems(input);
    // REQ-030 手順7: 前払の発注で支払が済んでいない時は、入荷指示は止めずに知らせる
    const advanceWarning = await purchaseOrderAdvanceWarning(this.scope.env.DB, input.orderId);

    const operatorId = await this.scope.operatorId();
    const headerId = await resolveConfiguredDocumentId(
      this.scope.env,
      "receipt_instruction",
      (id) => this.repo.findHeaderById(id).then((row) => !!row),
      input.id,
    );
    const now = new Date();

    const wfEnabled = await isReceivingInstructionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    // TSK-017: 承認の申請を作る時は、伝票の書き込みと申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、
    // 申請の無い伝票が残らないように。以前は伝票を書いてから申請を作り、作れなければ伝票を消していた)
    const workflowTx = wfEnabled ? recordWritesForBatch(this.repo, this.scope.db) : null;
    await (workflowTx?.repo ?? this.repo).createInstruction(
      headerId,
      input.partnerId,
      input.orderId || null,
      input.warehouseId,
      new Date(input.instructedReceiveDate),
      input.memo || null,
      resolvedItems,
      "UNAPPROVED",
      operatorId,
      now,
    );

    if (!wfEnabled) {
      await this.repo.updateHeaderStatus(headerId, "APPROVED");

      this.scope.recordAudit("CONFIRM_RECEIPT_INSTRUCTION_DIRECT", RESOURCE_KEY, headerId, null, {
        status: "APPROVED",
      });

      return {
        success: true,
        message: ["承認機能が無効のため、入荷指示を発行しました", advanceWarning].filter(Boolean).join(" / "),
        headerId,
      };
    }

    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const wfResult = await WorkflowEngine.startWorkflow(workflowTx!.db, {
      targetType: TARGET_TYPE,
      targetId: headerId,
      applicantId: applicantUserId,
      requestType: "REGISTER",
      amount: 0,
      comment: `入荷指示[${headerId}]の承認申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
      flowTarget: INVENTORY_FLOW_TARGETS.RECEIPT_INSTRUCTION,
    }, this.scope);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx!.commit();

    await finishApprovalSubmission({
      scope: this.scope,
      wfResult,
      comment: `入荷指示[${headerId}]の承認申請`,
      performedById: applicantUserId,
    });

    this.scope.recordAudit("SUBMIT_RECEIPT_INSTRUCTION_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
      status: "UNAPPROVED",
    });

    return {
      success: true,
      message: ["入荷指示の承認を申請しました", advanceWarning].filter(Boolean).join(" / "),
      headerId,
    };
  }

  async resubmitInstruction(
    headerId: string,
    input: CreateReceiptInstructionInput,
  ) {
    const db = this.scope.db;
    const header = await this.repo.findHeaderById(headerId);
    if (!header) throw new NotFoundError("対象の入荷指示が見つかりません");
    if (header.status !== "REMANDED") {
      throw new BadRequestError("差戻し状態の入荷指示のみ修正して再申請できます");
    }

    const resolvedItems = await this.validateAndResolveItems(input);
    const operatorId = await this.scope.operatorId();

    const wfEnabled = await isReceivingInstructionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.replaceInstructionItems(
        headerId,
        input.partnerId,
        input.orderId || null,
        input.warehouseId,
        new Date(input.instructedReceiveDate),
        input.memo || null,
        resolvedItems,
        "APPROVED",
      );

      this.scope.recordAudit("CONFIRM_RECEIPT_INSTRUCTION_DIRECT", RESOURCE_KEY, headerId, null, {
        status: "APPROVED",
      });

      return {
        success: true,
        message: "承認機能が無効のため、入荷指示を発行しました",
        headerId,
      };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.replaceInstructionItems(
      headerId,
      input.partnerId,
      input.orderId || null,
      input.warehouseId,
      new Date(input.instructedReceiveDate),
      input.memo || null,
      resolvedItems,
      "UNAPPROVED",
    );

    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
      targetType: TARGET_TYPE,
      targetId: headerId,
      applicantId: applicantUserId,
      requestType: "REGISTER",
      amount: 0,
      comment: `入荷指示[${headerId}]の再申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
    }, this.scope);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await finishApprovalSubmission({
      scope: this.scope,
      wfResult,
      comment: `入荷指示[${headerId}]の再申請`,
      performedById: applicantUserId,
    });

    this.scope.recordAudit("RESUBMIT_RECEIPT_INSTRUCTION_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
      status: "UNAPPROVED",
    });

    return {
      success: true,
      message: "入荷指示の再申請しました",
      headerId,
    };
  }

  // Item6 Phase6-4追加: shipment-instructions.service.tsのcancelInstructionと対称
  async cancelInstruction(headerId: string) {
    const header = await this.repo.findHeaderById(headerId);
    if (!header) throw new NotFoundError("対象の入荷指示が見つかりません");
    if (!["APPROVED", "PARTIALLY_FULFILLED", "REMANDED"].includes(header.status)) {
      throw new BadRequestError(
        `この状態の入荷指示は取消できません(現在の状態: ${header.status})。承認申請中の場合は「申請履歴・進捗一覧」画面の「取下げ」をご利用ください。`,
      );
    }

    await this.repo.updateHeaderStatus(headerId, "CANCELED");

    this.scope.recordAudit("CANCEL_RECEIPT_INSTRUCTION", RESOURCE_KEY, headerId, header, {
      status: "CANCELED",
    });

    return { success: true, message: "入荷指示を取消しました", headerId };
  }
}
