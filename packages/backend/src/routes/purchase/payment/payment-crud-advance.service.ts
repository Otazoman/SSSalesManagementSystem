import { PaymentRepository } from "./payment.repository";
import { RESOURCE_KEY } from "./payment-constants";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { recordWritesForBatch } from "../../../platform/repository/record-writes-for-batch";
import { createDb } from "../../../platform/db/create-db";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { findAdvancePaymentOfOrder } from "../../../platform/documents/advance-settlement";
import { isPurchaseOrderWorkflowGloballyEnabled } from "../../../workflow-engine/settings";
import type { AppContext } from "../../../platform/http/app-context";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 発注の前払の支払の作成
export class PaymentAdvanceService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  /**
   * REQ-030 手順6: 前払の発注から前払の支払を作る(発注1件に1つ)。明細は発注の全額の1行(税込・消費税は発注の値)。
   * 承認・支払消込・総合振込データは今の支払と同じ
   */
  async createAdvancePayment(c: AppContext, orderId: string) {
    const db = createDb(c.env.DB);
    const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId)).limit(1);
    if (!order) throw new NotFoundError("対象の発注が見つかりません");
    if (order.transactionType !== "ADVANCE") {
      throw new BadRequestError("取引区分が「前払」の発注だけ、前払の支払を作れます");
    }
    if ((await isPurchaseOrderWorkflowGloballyEnabled(c.env.COMPANY_SETTINGS)) && order.status !== "APPROVED") {
      throw new BadRequestError("発注が承認済みではないため、前払の支払を作れません");
    }
    if (!order.partnerId) throw new BadRequestError("仕入先が設定されていない発注からは、前払の支払を作れません");
    if (order.totalAmount <= 0) throw new BadRequestError("金額が0円以下の発注からは、前払の支払を作れません");
    const existing = await findAdvancePaymentOfOrder(c.env.DB, orderId);
    if (existing) throw new BadRequestError(`この発注には既に前払の支払[${existing.id}]があります`);
    await assertPartnerNotSuspended(c.env.DB, order.partnerId);

    const opId = await this.repo.getFallbackOperatorId(c);
    const paymentId = await resolveConfiguredDocumentId(c, "payment", (id) => this.repo.existsHeader(id), null);
    const now = new Date();
    const tx = recordWritesForBatch(this.repo, this.scope.db);
    await tx.repo.insertHeader({
      id: paymentId,
      partnerId: order.partnerId,
      title: order.title ? `${order.title}(前払)` : `発注[${order.id}]の前払`,
      paymentDate: now,
      mode: "PER_TRANSACTION",
      periodStart: null,
      periodEnd: null,
      status: "DRAFT",
      totalAmount: order.totalAmount,
      taxAmount: order.taxAmount ?? 0,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      memo: null,
      paymentType: "ADVANCE",
      orderId,
      createdBy: opId,
      updatedBy: opId,
      createdAt: now,
      updatedAt: now,
    });
    await tx.repo.insertItem({
      id: crypto.randomUUID(),
      paymentHeaderId: paymentId,
      purchaseRecognitionId: null,
      itemReceiptId: null,
      itemName: `発注[${order.id}]の前払${order.title ? ` ${order.title}` : ""}`,
      amount: order.totalAmount,
      taxAmount: order.taxAmount ?? 0,
      sortOrder: 0,
    });
    await tx.commit();

    c.executionCtx.waitUntil(
      logAuditEvent(c, "CREATE_ADVANCE_PAYMENT", RESOURCE_KEY, paymentId, null, {
        id: paymentId,
        orderId,
        partnerId: order.partnerId,
        totalAmount: order.totalAmount,
      }),
    );
    return { success: true, message: `前払の支払[${paymentId}]を作成しました`, id: paymentId };
  }
}
