import { PurchaseRequisitionRepository } from "./purchase-requisition.repository";
import { RESOURCE_KEY } from "./purchase-requisition-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseRequisitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { getSession } from "../../../platform/auth/get-session";
import { createDb } from "../../../platform/db/create-db";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 購買申請の承認申請(承認機能が無効なら直接確定)
export class PurchaseRequisitionApprovalService {
  private repo: PurchaseRequisitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRequisitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 購買申請の承認申請提出(DRAFT→PENDING_APPROVAL、承認機能OFFなら直接APPROVED)
  async submitForApproval(
    c: AppContext,
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    const requisition = await this.repo.findRequisitionById(id);
    if (!requisition) throw new NotFoundError("対象の購買申請が見つかりません");
    if (requisition.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の購買申請のみ承認申請できます");
    }
    // REQ-019: 仕入先はマスタからの選択だけ。申請(確定)する時は、仕入先マスタの指定を必須にする(下書きの保存・CSV の取込は今のまま)
    if (!requisition.partnerId) {
      throw new BadRequestError("仕入先をマスタから選択してから申請してください");
    }

    const employeeNumber = await this.repo.getFallbackOperatorId(c);
    const wfEnabled = await isPurchaseRequisitionWorkflowGloballyEnabled(
      c.env.COMPANY_SETTINGS,
    );

    if (!wfEnabled) {
      await this.repo.updateRequisition(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      c.executionCtx.waitUntil(
        logAuditEvent(c, "APPROVE_PURCHASE_REQUISITION_DIRECT", RESOURCE_KEY, id, requisition, {
          status: "APPROVED",
        }),
      );
      return {
        success: true,
        message: "承認機能が無効のため、購買申請を確定しました",
      };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateRequisition(id, {
      status: "PENDING_APPROVAL",
      updatedBy: employeeNumber,
      updatedAt: new Date(),
    });

    const session = await getSession(c);
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const db = createDb(c.env.DB);
    // Item9 Phase2で構築した汎用マッチ機構の実利用: matchField="requestType"のフローを
    // admin側で設定すれば、購買区分(都度/定期/前払)ごとに異なる承認ルートを組める
    const wfResult = await WorkflowEngine.startWorkflow(workflowTx.db, {
      targetType: "purchase_requisitions",
      targetId: id,
      applicantId: applicantUserId,
      requestType: "REGISTER",
      amount: requisition.totalAmount || 0,
      comment: `購買申請[${id}]の承認申請`,
      matchPayload: { requestType: requisition.requestType },
      applicantDepartmentSurrogateId,
    }, c);

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      c,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `購買申請[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    c.executionCtx.waitUntil(
      logAuditEvent(c, "SUBMIT_PURCHASE_REQUISITION_FOR_APPROVAL", RESOURCE_KEY, id, requisition, {
        status: "PENDING_APPROVAL",
      }),
    );

    return { success: true, message: "購買申請の承認を申請しました" };
  }
}
