import { purchaseOrderAdvanceWarning } from "../../../platform/documents/advance-settlement";
import { ReceiptsRepository } from "./receipts.repository";
import { ShipmentsRepository } from "../shipments/shipments.repository";
import { CreateReceiptInput } from "./receipts.schema";
import { StocksService } from "../stocks/stocks.service";
import { ReceiptInstructionsRepository } from "../receipt-instructions/receipt-instructions.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import {
  isReceivingWorkflowGloballyEnabled,
  isReceivingResultWorkflowGloballyEnabled,
} from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { assignTransferItemsToReceiptLines, recalculateTransfersOfReceipt } from "../transfers/transfers.ledger";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { INVENTORY_FLOW_TARGETS } from "../../../workflow-engine/target-adapters/inventory-stock.adapter";
import type { AppContext } from "../../../platform/http/app-context";

const RESOURCE_KEY = "inventory_stock";

import { ReceiptsItemResolverService } from "./receipts-item-resolver.service";
import type { RequestScope } from "../../../platform/http/request-scope";

// 入庫の登録(createReceipt)と、差戻しされた入庫の修正して再申請(resubmitReceipt)。
// 承認機能の有無に応じて、即時の在庫反映または承認の申請を行う
export class ReceiptsSubmitService {
  constructor(
    private repo: ReceiptsRepository,
    private resolver: ReceiptsItemResolverService,
    private scope: RequestScope,
  ) {}

  async createReceipt(c: AppContext, rawInput: CreateReceiptInput) {
    const db = createDb(c.env.DB);
    // REQ-006: 倉庫間移動の入荷指示の実績なら、明細に移動の明細を付ける(輸送中の残りの確認・消し込みに使う)
    const input: CreateReceiptInput = {
      ...rawInput,
      items: await assignTransferItemsToReceiptLines(db, rawInput.receiptInstructionId, rawInput.items),
    };
    const { resolvedItems, warehouseType, effectivePartnerId, effectiveOrderId } = await this.resolver.validateAndResolveItems(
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
    const workflowTx = wfEnabled ? recordWritesForBatch(this.repo, this.scope.db) : null;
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
  async resubmitReceipt(c: AppContext, headerId: string, input: CreateReceiptInput) {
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

    const { resolvedItems, warehouseType, effectivePartnerId, effectiveOrderId } = await this.resolver.validateAndResolveItems(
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
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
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
