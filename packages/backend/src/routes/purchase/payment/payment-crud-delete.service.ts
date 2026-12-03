import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { WorkflowEngine } from "../../../workflow-engine/engine";
import { createDb } from "../../../platform/db/create-db";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 支払の削除
export class PaymentDeleteService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  /**
   * REQ-030 手順2: 支払の削除。下書きで、支払消込(申請中・差戻しを含む)が1件も無い支払だけ削除できる。
   * 明細・支払消込は外部キーの cascade で消える。つないでいた仕入は未払に戻す(支払を作る時に支払済みにしているため)
   */
  async deletePayment(c: AppContext, id: string) {
    const header = await this.repo.findHeaderById(id);
    if (!header) throw new NotFoundError("対象の支払データが見つかりません");
    if (header.status !== "DRAFT") {
      throw new BadRequestError("下書きの支払だけ削除できます(承認申請中・承認済みの支払は削除できません)");
    }
    const disbursements = await this.repo.findDisbursementsByHeaderId(id);
    if (disbursements.length > 0) {
      throw new BadRequestError("支払消込が記録されているため削除できません。支払消込を取り消してから削除してください");
    }
    const items = await this.repo.findItemsByHeaderId(id);
    const recognitionIds = [
      ...new Set(items.map((item) => item.purchaseRecognitionId).filter((rid): rid is string => !!rid)),
    ];

    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.markRecognitionsAsUnpaid(recognitionIds);
    await tx.repo.deleteHeader(id);
    await tx.commit();
    // 差し戻された支払の申請が残っていれば閉じる(他の伝票の削除と同じ)
    await WorkflowEngine.closeRemandedRequestsOfDeletedTarget(createDb(c.env.DB), "purchase_payment", id);

    c.executionCtx.waitUntil(
      logAuditEvent(c, "DELETE_PAYMENT", RESOURCE_KEY, id, header, { id, purchaseRecognitionIds: recognitionIds }),
    );
    return { success: true, message: "支払を削除しました" };
  }
}
