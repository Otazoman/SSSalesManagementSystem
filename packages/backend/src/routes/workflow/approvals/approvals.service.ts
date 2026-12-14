import { WorkflowEngine } from "../../../workflow-engine/engine";
import { ApprovalRepository } from "./approvals.repository";
import type { ApprovalInput } from "./approvals.schema";
import { finishApprovalSubmission } from "../../../workflow-engine/finish-approval-submission";
import { getTargetAdapter } from "../../../workflow-engine/target-adapters/registry";
import { BadRequestError, isHttpError } from "../../../platform/http/http-error";
import { findPendingApprovalTargetIds } from "../../../platform/csv/csv-approval-import";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { RequestScope } from "../../../platform/http/request-scope";

const RESOURCE_KEY = "approval_requests";

// 変更申請の header の取引先が「空の値」かどうか(null・空文字・空白のみ)。
// header や partnerId のキーが無い場合は「取引先を変えない」扱いのため false を返す(承認時の反映で値を書かない)。
// sales-order-approval.service.ts(受注の変更申請)からも使う。
export function isEmptyPartnerId(header: unknown): boolean {
  if (typeof header !== "object" || header === null || !("partnerId" in header)) return false;
  const partnerId = header.partnerId;
  return partnerId === null || (typeof partnerId === "string" && partnerId.trim() === "");
}

// 変更申請を出せる伝票。承認時の反映(quotes/sales-invoices の adapter)で取引先を空に書いてしまう変更申請を、申請の段階で 400 にする対象
const PARTNER_REQUIRED_UPDATE_TARGETS = new Set([
  "sales_quotes",
  "sales_invoices",
  "sales_orders",
  "purchase_orders",
  "purchase_recognitions",
  "purchase_requisitions",
]);

export class ApprovalService {
  /**
   * 申請提出（新規申請時：第1承認者へメール通知）
   * マスタ（partners等）・伝票（quotes等）共通の申請受付処理。
   */
  static async handleRequestUpdate(
    scope: RequestScope,
    input: ApprovalInput,
  ) {
    const db = scope.db;
    const {
      targetType,
      targetId,
      requestType,
      payload,
      comment,
      applicantDepartmentSurrogateId,
    } = input;

    // 見積・売上の変更申請(UPDATE)で取引先を空にする申請は、承認時の反映で NOT NULL 違反の 500 になるため、申請の段階で 400 にする
    if (
      PARTNER_REQUIRED_UPDATE_TARGETS.has(targetType) &&
      (requestType || "UPDATE") === "UPDATE" &&
      isEmptyPartnerId(payload.header)
    ) {
      throw new BadRequestError("取引先を選択してください");
    }
    // BUG-159: 伝票の変更申請が承認待ちの間に、もう一度申請すると前の申請が何も知らせずに取り消されていたため、止める(受注は
    // sales-order-approval.service.ts で止めている)。差し戻された申請は承認待ちではないので、直して申請し直せる
    if (
      PARTNER_REQUIRED_UPDATE_TARGETS.has(targetType) &&
      (requestType || "UPDATE") === "UPDATE" &&
      (await findPendingApprovalTargetIds(db, targetType, [targetId])).size > 0
    ) {
      throw new BadRequestError(
        "承認待ちの申請があるため、変更を申請できません。承認されるか、申請を取り下げてから申請してください",
      );
    }

    const operatorId =
      await ApprovalRepository.getAuthenticatedOperatorId(scope, db);

    let creditLimitAmount = 0;
    const isRegister = requestType === "REGISTER";

    const targetAdapter = getTargetAdapter(targetType);
    if (targetAdapter?.resolveAmount) {
      try {
        creditLimitAmount = await targetAdapter.resolveAmount({
          db,
          targetId,
          isRegister,
          payload,
        });
      } catch (err) {
        if (isHttpError(err)) {
          return {
            status: err.status as ContentfulStatusCode,
            data: { success: false, message: err.message },
          };
        }
        throw err;
      }
    }

    const snapshotJsonString = JSON.stringify(payload);

    const finalRequestType = (requestType || "UPDATE") as
      | "REGISTER"
      | "UPDATE"
      | "SUSPEND"
      | "DELETE";

    const wfResult = await WorkflowEngine.startWorkflow(db, {
      targetType: targetType,
      targetId: targetId,
      applicantId: operatorId,
      requestType: finalRequestType,
      amount: creditLimitAmount,
      comment: comment || `${targetType} の承認申請`,
      matchPayload: payload,
      applicantDepartmentSurrogateId: applicantDepartmentSurrogateId || null,
      contextData: {
        antiSocialCheckStatus:
          (payload.antiSocialCheckStatus as string | null) || null,
        antiSocialCheckMemo:
          (payload.antiSocialCheckMemo as string | null) || null,
        generalMemo: snapshotJsonString,
      },
    }, scope);

    if (!wfResult.success) {
      return {
        status: 400 as const,
        data: { success: false, message: wfResult.message },
      };
    }

    // --- 申請時のメール送信（第1承認者宛て） ---
    await finishApprovalSubmission({
      scope,
      wfResult,
      comment,
      performedById: operatorId,
    });

    await scope.recordAuditNow("REQUEST_APPROVAL_WORKFLOW", RESOURCE_KEY, targetId, null, {
      targetType,
      targetId,
      requestType: finalRequestType,
      comment,
      snapshotJsonString,
    });

    return {
      status: 200 as const,
      data: {
        success: true,
        message: `対象[${targetId}]を申請しました`,
      },
    };
  }
}
