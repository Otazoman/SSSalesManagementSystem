import { ShipmentsRepository, ResolvedShipmentItem } from "./shipments.repository";
import { CreateShipmentInput } from "./shipments.schema";
import { ShipmentInstructionsRepository } from "../shipment-instructions/shipment-instructions.repository";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import {
  isShippingWorkflowGloballyEnabled,
  isShippingResultWorkflowGloballyEnabled,
} from "../../../workflow-engine/settings";
import { withBom, buildCsvContent, csvField } from "../../../platform/csv/csv-writer";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { recalculateTransfersOfShipment } from "../transfers/transfers.ledger";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { INVENTORY_FLOW_TARGETS } from "../../../workflow-engine/target-adapters/inventory-stock.adapter";
import { StocksService } from "../stocks/stocks.service";
import type { AppContext } from "../../../platform/http/app-context";
import { ShipmentsItemResolverService } from "./shipments-item-resolver.service";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "inventory_stock";

// 出庫の登録(createShipment)と、差戻しされた出庫の修正して再申請(resubmitShipment)。
// 承認機能の有無に応じて、即時の在庫反映または承認の申請を行う
export class ShipmentsSubmitService {
  constructor(
    private repo: ShipmentsRepository,
    private resolver: ShipmentsItemResolverService,
    private scope: RequestScope,
  ) {}

  async createShipment(c: AppContext, input: CreateShipmentInput) {
    const db = createDb(c.env.DB);
    const { resolvedItems, warehouseType, effectivePartnerId, destinationWarehouseId, salesOrderId } =
      await this.resolver.resolveShipmentItems(c, input);

    const operatorId = await resolveOperatorEmployeeNumber(c, db);
    // Item7フィードバック: 従来UUIDだったIDを、会社設定(document_number_formats)で
    // 制御可能な管理番号形式に変更(既存レコードはUUIDのまま、新規作成分のみこの形式になる)
    const headerId = await resolveConfiguredDocumentId(
      c,
      "shipment",
      (id) => this.repo.findHeaderById(id).then((row) => !!row),
      null,
    );
    const now = new Date();

    const wfEnabled =
      warehouseType === "EXTERNAL"
        ? await isShippingResultWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)
        : await isShippingWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);
    // TSK-017: 承認の申請を作る時は、伝票の書き込みと申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、
    // 申請の無い伝票が残らないように。以前は伝票を書いてから申請を作り、作れなければ伝票を消していた)
    const workflowTx = wfEnabled ? recordWritesForBatch(this.repo, this.scope.db) : null;
    await (workflowTx?.repo ?? this.repo).createShipment(
      headerId,
      new Date(input.shippedDate),
      input.memo || null,
      resolvedItems,
      "UNAPPROVED",
      operatorId,
      now,
      effectivePartnerId,
      input.shipmentInstructionId || null,
      salesOrderId,
      destinationWarehouseId,
    );

    const csv = this.buildCsv(headerId, resolvedItems);

    if (!wfEnabled) {
      await this.repo.updateHeaderStatus(headerId, "APPROVED");
      const stocksService = StocksService.fromDb(db);
      await stocksService.applyShipmentItems(resolvedItems, headerId, operatorId, now);
      await this.resolver.releaseReservationsForShippedItems(db, resolvedItems, now);
      if (input.shipmentInstructionId) {
        const instructionsRepo = ShipmentInstructionsRepository.fromDb(db);
        await instructionsRepo.recalculateFulfillment(input.shipmentInstructionId);
        // REQ-006: 倉庫間移動の出荷指示の実績なら、移動に結び付けて「輸送中」にする
        await recalculateTransfersOfShipment(db, headerId, now);
      }
      // PERF-07 B-6: 納品書 PDF は自動では作らない(サーバーで作ると無料プランの CPU 時間の上限を超えるため)。出荷の画面の「納品書PDFを作成」でブラウザが作る

      c.executionCtx.waitUntil(
        logAuditEvent(c, "CONFIRM_STOCK_SHIPMENT_DIRECT", RESOURCE_KEY, headerId, null, {
          status: "APPROVED",
        }),
      );

      return {
        success: true,
        message: "承認機能が無効のため、出庫を確定しました",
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
      comment: `出庫[${headerId}]の承認申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
      flowTarget: INVENTORY_FLOW_TARGETS.SHIPMENT,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx!.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `出庫[${headerId}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_STOCK_SHIPMENT_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
        status: "UNAPPROVED",
      }),
    );

    return {
      success: true,
      message: "出庫の承認を申請しました",
      headerId,
      csv,
    };
  }

  // 修正して再提出: 差戻し(REMANDED)された出庫を、新規伝票を作らず同じheaderIdのまま
  // 内容を書き換えて再申請する。WorkflowEngine.startWorkflow()は同一targetIdの既存
  // PENDING/REMANDED申請を自動でSUPERSEDEDにする仕組みを持つため、それをそのまま利用する
  async resubmitShipment(c: AppContext, headerId: string, input: CreateShipmentInput) {
    const db = createDb(c.env.DB);
    const header = await this.repo.findHeaderById(headerId);
    if (!header) throw new NotFoundError("対象の出庫が見つかりません");
    if (header.status !== "REMANDED") {
      throw new BadRequestError("差戻し状態の出庫のみ修正して再申請できます");
    }
    // REQ-005: 直送完了の出庫は、入庫の承認に合わせて確定するため、出庫だけで再提出しない
    if (header.directReceiptHeaderId) {
      throw new BadRequestError("直送完了の出庫は修正して再提出できません。発注の画面から直送完了をやり直してください");
    }
    // REQ-006: 倉庫間移動の出庫は、移動の明細と数量を合わせるため修正して再提出しない
    if (await this.repo.isTransferShipment(headerId)) {
      throw new BadRequestError("倉庫間移動の出庫は修正して再提出できません。申請を取り下げて、倉庫間移動の画面から作り直してください");
    }

    const { resolvedItems, warehouseType, effectivePartnerId, destinationWarehouseId, salesOrderId } =
      await this.resolver.resolveShipmentItems(c, input);
    const operatorId = await resolveOperatorEmployeeNumber(c, db);
    const now = new Date();

    const wfEnabled =
      warehouseType === "EXTERNAL"
        ? await isShippingResultWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)
        : await isShippingWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      await this.repo.replaceShipmentItems(
        headerId,
        new Date(input.shippedDate),
        input.memo || null,
        resolvedItems,
        "APPROVED",
        effectivePartnerId,
        salesOrderId,
        destinationWarehouseId,
      );
      const stocksService = StocksService.fromDb(db);
      await stocksService.applyShipmentItems(resolvedItems, headerId, operatorId, now);
      await this.resolver.releaseReservationsForShippedItems(db, resolvedItems, now);
      // PERF-07 B-6: 納品書 PDF は自動では作らない(サーバーで作ると無料プランの CPU 時間の上限を超えるため)。出荷の画面の「納品書PDFを作成」でブラウザが作る

      c.executionCtx.waitUntil(
        logAuditEvent(c, "CONFIRM_STOCK_SHIPMENT_DIRECT", RESOURCE_KEY, headerId, null, {
          status: "APPROVED",
        }),
      );

      return {
        success: true,
        message: "承認機能が無効のため、出庫を確定しました",
        headerId,
        csv: this.buildCsv(headerId, resolvedItems),
      };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.replaceShipmentItems(
      headerId,
      new Date(input.shippedDate),
      input.memo || null,
      resolvedItems,
      "UNAPPROVED",
      effectivePartnerId,
      salesOrderId,
      destinationWarehouseId,
    );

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
      comment: `出庫[${headerId}]の再申請`,
      applicantDepartmentSurrogateId: input.applicantDepartmentSurrogateId,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `出庫[${headerId}]の再申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "RESUBMIT_STOCK_SHIPMENT_FOR_APPROVAL", RESOURCE_KEY, headerId, null, {
        status: "UNAPPROVED",
      }),
    );

    return {
      success: true,
      message: "出庫の再申請しました",
      headerId,
      csv: this.buildCsv(headerId, resolvedItems),
    };
  }

  private buildCsv(headerId: string, items: ResolvedShipmentItem[]) {
    const headers = [
      "headerId",
      "itemId",
      "warehouseId",
      "locationId",
      "lotNumber",
      "qualityStatus",
      "accountCode",
      "quantity",
    ];
    const rows = items.map((item) =>
      [
        csvField(headerId),
        csvField(item.itemId),
        csvField(item.warehouseId),
        csvField(item.locationId),
        csvField(item.lotNumber),
        csvField(item.qualityStatus),
        csvField(item.accountCode),
        csvField(item.shippedQuantity),
      ].join(","),
    );
    return withBom(buildCsvContent(headers, rows));
  }
}
