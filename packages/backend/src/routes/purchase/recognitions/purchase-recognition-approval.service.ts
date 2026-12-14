import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { RESOURCE_KEY } from "./purchase-recognition-constants";
import { assertPurchaseRemainingQuantities } from "./purchase-recognition-remaining-quantity";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { notifyApprovalRequestSubmitted } from "../../../workflow-engine/notifier";
import { isPurchaseRecognitionWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の承認申請(承認機能が無効なら直接確定)
export class PurchaseRecognitionApprovalService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  async submitForApproval(
    id: string,
    applicantDepartmentSurrogateId?: string | null,
  ) {
    const recognition = await this.repo.findRecognitionById(id);
    if (!recognition) throw new NotFoundError("対象の仕入が見つかりません");
    if (recognition.status !== "DRAFT") {
      throw new BadRequestError("下書き状態の仕入のみ承認申請できます");
    }

    const employeeNumber = await this.scope.operatorId();
    const wfEnabled = await isPurchaseRecognitionWorkflowGloballyEnabled(this.scope.env.COMPANY_SETTINGS);

    if (!wfEnabled) {
      // BUG-141: 直接確定(承認の反映と同じ残数量の検証)。確定の書き込みより前に読む。自分自身の承認済みの数量は数えない
      const items = await this.repo.findRecognitionItems(id);
      if (items.some((item) => !!item.sourceOrderItemId)) {
        const settings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};
        await assertPurchaseRemainingQuantities(
          this.repo,
          settings,
          { id, documentType: recognition.documentType ?? "PURCHASE", items },
          { excludeRecognitionIds: [id], messagePrefix: `仕入[${id}]を承認できません: ` },
        );
      }
      await this.repo.updateRecognition(id, {
        status: "APPROVED",
        updatedBy: employeeNumber,
        updatedAt: new Date(),
      });
      this.scope.recordAudit("APPROVE_PURCHASE_RECOGNITION_DIRECT", RESOURCE_KEY, id, recognition, {
        status: "APPROVED",
      });
      return { success: true, message: "承認機能が無効のため、仕入を確定しました" };
    }

    // TSK-017: 伝票の書き込みと承認の申請の書き込みを1回の batch で行う(申請を作れない・途中で失敗した時に、伝票だけが申請中の状態で残らないように。以前は書いてから申請を作り、作れなければ元に戻していた)
    const workflowTx = recordWritesForBatch(this.repo, this.scope.db);
    await workflowTx.repo.updateRecognition(id, {
      status: "PENDING_APPROVAL",
      updatedBy: employeeNumber,
      updatedAt: new Date(),
    });

    const session = await this.scope.session();
    const applicantUserId = session?.userId;
    if (!applicantUserId) {
      throw new BadRequestError("認証情報が確認できません");
    }

    const db = this.scope.db;
    const wfResult = await WorkflowEngine.startWorkflow(
      workflowTx.db,
      {
        targetType: "purchase_recognitions",
        targetId: id,
        applicantId: applicantUserId,
        requestType: "REGISTER",
        amount: recognition.totalAmount || 0,
        comment: `仕入[${id}]の承認申請`,
        applicantDepartmentSurrogateId,
      },
      this.scope,
    );

    if (!wfResult.success) throw new BadRequestError(wfResult.message);
    await workflowTx.commit();

    await notifyApprovalRequestSubmitted({
      scope: this.scope,
      requestId: wfResult.requestId!,
      approverEmails: wfResult.approverEmails || [],
      comment: `仕入[${id}]の承認申請`,
      performedById: applicantUserId,
    });

    this.scope.recordAudit("SUBMIT_PURCHASE_RECOGNITION_FOR_APPROVAL", RESOURCE_KEY, id, recognition, {
      status: "PENDING_APPROVAL",
    });

    return { success: true, message: "仕入の承認を申請しました" };
  }
}
