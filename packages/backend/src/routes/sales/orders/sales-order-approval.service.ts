import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { findAdvanceBillingOfOrder, assertAdvanceDocumentUnchanged } from "../../../platform/documents/advance-settlement";
import { recalculateDocumentTotals } from "../../../platform/tax/recalculate-document-totals";
import {
  WarehouseStockReservationRepository,
  reserveOrderItemsWarehouseAware,
  releaseOrderItemsWarehouseAware,
  adjustReservationForUpdateSubmission,
  revertPendingUpdateReservationOutcome,
  PendingUpdateReservationOutcome,
} from "../../../platform/inventory/warehouse-stock-reservation.repository";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { createDb } from "../../../platform/db/create-db";
import { WorkflowTasksRepository } from "../../workflow/workflow-tasks/workflow-tasks.repository";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { isEmptyPartnerId } from "../../workflow/approvals/approvals.service";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isSalesOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { SalesOrderRepository } from "./sales-order.repository";
import { RESOURCE_KEY } from "./sales-order-constants";
import { SalesOrderWarningService } from "./sales-order-warning.service";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { SalesOrderPayload } from "./sales-order.schema";

// 変更申請の内容(body と、承認フローの退避内容 generalMemo の JSON)の型。
// submit-update の body は routes で検証せずに受け取るため、ここでは実際に読む・書く項目の型を使う。
// 旧い退避データには無い項目があるため、header は optional(Partial)にする。
export type SalesOrderUpdateHeader = Partial<SalesOrderPayload>;
export type SalesOrderUpdateItem = NonNullable<SalesOrderPayload["items"]>[number];

// 受注の承認申請(新規の承認申請・承認済み受注の変更申請)
export class SalesOrderApprovalService {
  private repo: SalesOrderRepository;
  private scope: RequestScope;
  private warning: SalesOrderWarningService;

  constructor(repo: SalesOrderRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
    this.warning = new SalesOrderWarningService(repo, scope);
  }

  // Item7: 受注の承認申請提出(DRAFT→PENDING_APPROVAL、承認機能OFFなら直接APPROVED)。
  // 与信確認は警告のみ(保存・確定自体はブロックしない)。承認ワークフローのON/OFFに
  // 関わらず常に実施する(ユーザー確認済み)
  async submitForApproval(
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    const order = await this.repo.findOrderById(id);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");
    if (order.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の受注のみ承認申請できます");
    }

    const employeeNumber = await this.scope.operatorId();
    const wfEnabled = await isSalesOrderWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);
    const creditWarning = await this.warning.buildCreditWarning(order.partnerId, order.totalAmount || 0, id);

    if (!wfEnabled) {
      // Item7残課題2-5: 受注確定(APPROVED)時に倉庫単位で在庫を引き当てる。与信警告と同じ
      // 非ブロッキング方針に変更(以前は在庫不足時に400エラーで確定自体をブロックしていたが、
      // 一部倉庫・全倉庫で不足しても承認は通し、不足分をbackorderedQuantityとして記録する)
      const orderItems = await this.repo.findOrderItems(id);
      const warehouseReservationRepo = new WarehouseStockReservationRepository(this.scope.env.DB);
      const reservationResults = await reserveOrderItemsWarehouseAware(
        warehouseReservationRepo,
        orderItems,
        new Date(),
      );
      for (const [orderItemId, result] of reservationResults) {
        await this.repo.updateOrderItemBackorder(orderItemId, result.backorderedQuantity);
      }
      const backorderWarning = this.warning.buildBackorderWarning(reservationResults);

      await this.repo.updateOrder(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      this.scope.recordAudit("APPROVE_SALES_ORDER_DIRECT", RESOURCE_KEY, id, order, {
        status: "APPROVED",
      });
      return {
        success: true,
        message: "承認機能が無効のため、受注を確定しました",
        warning: [creditWarning, backorderWarning].filter(Boolean).join(" / ") || undefined,
      };
    }

    // TSK-017: 申請者の確認は、在庫を引き当てる前に行う(以前は引き当てて申請中にした後に確かめていたため、
    // 認証情報が無いと、引当と申請中のまま残った)
    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    // Item7残課題2-5フォローアップ6: 承認フローON時も、在庫は「早い者勝ち」で他の受注に
    // 先に消費されうる資源のため、与信確認(承認確定時でよい)とは異なり申請提出時点で確保する
    // (ユーザー確認済み)。明細行は既にDRAFTとしてDB上に実在するため、通常の引当処理と同じ関数を
    // そのまま使える(承認確定時には再度引当を行わない、二重引当になるため)
    const orderItems = await this.repo.findOrderItems(id);
    const warehouseReservationRepo = new WarehouseStockReservationRepository(this.scope.env.DB);
    const reservationResults = await reserveOrderItemsWarehouseAware(
      warehouseReservationRepo,
      orderItems,
      new Date(),
    );
    for (const [orderItemId, result] of reservationResults) {
      await this.repo.updateOrderItemBackorder(orderItemId, result.backorderedQuantity);
    }
    const backorderWarning = this.warning.buildBackorderWarning(reservationResults);

    // TSK-017: 申請中への変更と承認の申請の書き込みは1回の batch で行う。在庫の引当は読んでから書く作りのため
    // batch にまとめられず先に書いているので、申請を作れない・途中で失敗した時(エラーを投げた時も)は、引当を解放する
    // (以前は、申請の処理がエラーを投げると、引当と申請中のまま残った)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateOrder(id, {
      status: "PENDING_APPROVAL",
      updatedBy: employeeNumber,
      updatedAt: new Date(),
    });
    let wfResult: Awaited<ReturnType<typeof WorkflowEngine.startWorkflow>>;
    try {
      wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
        targetType: "sales_orders",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: order.totalAmount || 0,
        comment: `受注[${id}]の承認申請`,
        applicantDepartmentSurrogateId,
      }, this.scope);
      if (!wfResult.success) throw new BadRequestError(wfResult.message);
      await workflowTx.commit();
    } catch (err) {
      // 申請中への変更は書いていないため、受注は DRAFT のまま。直前に確保した引当だけを解放する
      await releaseOrderItemsWarehouseAware(warehouseReservationRepo, orderItems, new Date());
      throw err;
    }

    await notifyApprovalRequestSubmitted({
      scope: this.scope,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `受注[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    this.scope.recordAudit("SUBMIT_SALES_ORDER_FOR_APPROVAL", RESOURCE_KEY, id, order, {
      status: "PENDING_APPROVAL",
    });

    return {
      success: true,
      message: "受注の承認を申請しました",
      warning: [creditWarning, backorderWarning].filter(Boolean).join(" / ") || undefined,
    };
  }

  // Item7残課題2-5フォローアップ6: 承認済み受注への変更申請の提出(申請時点で在庫を確保する)。
  // 従来は汎用エンドポイント(/api/approvals/request-update)をフロントから直接呼んでいたが、
  // 在庫は早い者勝ちで他の受注に先に消費されうるため、submitForApprovalと同様このsales_orders
  // 固有のエンドポイントで在庫確保を行ってからWorkflowEngineへ渡す方式に変更した
  async submitUpdateForApproval(
    id: string,
    body: {
      header: SalesOrderUpdateHeader;
      items: SalesOrderUpdateItem[];
      comment?: string;
      applicantDepartmentSurrogateId?: string | null;
    },
  ) {
    const order = await this.repo.findOrderById(id);
    if (!order) throw new NotFoundError("対象の受注が見つかりません");
    if (order.status !== "APPROVED") {
      throw new BadRequestError("確定済みの受注のみ変更申請できます");
    }
    // 取引先が空の変更申請は、承認時の反映で NOT NULL 違反の 500 になるため、申請の段階で 400 にする(キーが無い時は変えない扱い)
    if (isEmptyPartnerId(body.header)) {
      throw new BadRequestError("取引先を選択してください");
    }
    // REQ-030 手順6: 前受請求を作った後は、変更の申請でも金額・明細・取引区分を変えられない
    const advanceBilling = await findAdvanceBillingOfOrder(this.scope.env.DB, id);
    if (advanceBilling) {
      const totals = await recalculateDocumentTotals(
        this.scope.env.COMPANY_SETTINGS,
        { items: body.items, totalAmount: Number(body.header.totalAmount) || 0, taxAmount: Number(body.header.taxAmount) || 0 },
        await this.repo.findTaxCategoryRates(),
      );
      assertAdvanceDocumentUnchanged({
        documentId: advanceBilling.id,
        label: "前受請求",
        old: order,
        next: {
          totalAmount: totals.totalAmount || 0,
          taxAmount: totals.taxAmount || 0,
          transactionType: body.header.transactionType ?? order.transactionType,
        },
      });
    }

    const db = createDb(this.scope.env.DB);
    const activeRequest = await WorkflowTasksRepository.getActiveMasterApprovalRequest(
      db,
      id,
      "sales_orders",
    );
    if (activeRequest) {
      throw new BadRequestError(
        "既に申請済みの変更申請(または削除申請)があります。完了後に再度お試しください。",
      );
    }

    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const oldItems = await this.repo.findOrderItems(id);
    const warehouseReservationRepo = new WarehouseStockReservationRepository(this.scope.env.DB);
    const now = new Date();
    // 型の食い違い(見つかった分): WarehouseAwareOrderItem.id は必須だが、新しく追加した明細には id が無い。
    // adjustReservationForUpdateSubmission は id を読まないため、ここでは any のままにする(振る舞いは変えない)
    const newItems: any[] = Array.isArray(body.items) ? body.items : [];
    const reservationOutcome: PendingUpdateReservationOutcome = await adjustReservationForUpdateSubmission(
      warehouseReservationRepo,
      oldItems,
      newItems,
      now,
    );

    // TSK-017: 承認の申請の書き込みは記録だけして、申請を作れた時に書き込む。在庫の引当の調整は読んでから書く作りのため
    // 先に書いているので、申請を作れない・途中で失敗した時(エラーを投げた時も)は、調整を元に戻す
    // (以前は、申請の処理がエラーを投げると、引当を変えたまま残った)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    let wfResult: Awaited<ReturnType<typeof WorkflowEngine.startWorkflow>>;
    try {
      wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
        targetType: "sales_orders",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "UPDATE",
        amount: Number(body.header?.totalAmount) || 0,
        comment: body.comment || `受注[${id}]の変更申請`,
        applicantDepartmentSurrogateId: body.applicantDepartmentSurrogateId,
        contextData: {
          generalMemo: JSON.stringify({ header: body.header, items: newItems, reservationOutcome }),
        },
      }, this.scope);
      if (!wfResult.success) throw new BadRequestError(wfResult.message);
      await workflowTx.commit();
    } catch (err) {
      // 承認フロー開始に失敗した場合、直前に確保した引当調整を元に戻す
      await revertPendingUpdateReservationOutcome(warehouseReservationRepo, reservationOutcome, oldItems, now);
      throw err;
    }

    await notifyApprovalRequestSubmitted({
      scope: this.scope,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: body.comment || `受注[${id}]の変更申請`,
      performedById: applicantUserId,
    });

    this.scope.recordAudit("REQUEST_UPDATE_SALES_ORDER", RESOURCE_KEY, id, order, {
      requestId: wfResult.requestId,
    });

    const backorderedCount = reservationOutcome.items.filter((i) => i.backorderedQuantity > 0).length;
    const backorderWarning =
      backorderedCount > 0
        ? `在庫不足のため引当できなかった明細が${backorderedCount}件あります(バックオーダー)。在庫確保後、在庫一覧または受注画面から再引当を行ってください`
        : undefined;

    return {
      success: true,
      message: "受注の変更を申請しました",
      warning: backorderWarning,
    };
  }
}
