import { PaymentRepository } from "./payment.repository";
import type { RequestScope } from "../../../platform/http/request-scope";
import { RESOURCE_KEY } from "./payment-constants";
import { CreatePaymentPayload } from "./payment.schema";
import { PurchaseRecognitionRepository } from "../recognitions/purchase-recognition.repository";
import { logAuditEvent } from "../../../platform/audit/log-audit-event";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { resolveConfiguredDocumentId } from "../../../platform/id/resolve-document-id";
import { signedAmount } from "../../../platform/documents/red-slip";
import { assertPartnerNotSuspended } from "../../../platform/partners/suspended-partner";
import { PaymentReceiptLinkService } from "./payment-crud-receipt-link.service";

// 役割: 支払の登録(検収記録・仕入・手入力の明細の検証と保存)
export class PaymentCreateService {
  private repo: PaymentRepository;
  private scope: RequestScope;
  private receiptLink: PaymentReceiptLinkService;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
    this.receiptLink = new PaymentReceiptLinkService(repo, scope);
  }

  private validateCreatePayload(
    body: CreatePaymentPayload,
    itemReceipts: NonNullable<CreatePaymentPayload["itemReceipts"]>,
    manualItems: NonNullable<CreatePaymentPayload["manualItems"]>,
  ) {
    const totalLineCount = body.purchaseRecognitionIds.length + itemReceipts.length + manualItems.length;
    if (totalLineCount === 0) {
      throw new BadRequestError("対象の仕入・検収記録、または明細を1件以上指定してください");
    }
    if (body.mode === "PER_TRANSACTION" && totalLineCount !== 1) {
      throw new BadRequestError(
        "都度支払(PER_TRANSACTION)では対象を合計1件のみ選択してください",
      );
    }
    if (body.mode === "PERIODIC") {
      if (!body.periodStart || !body.periodEnd) {
        throw new BadRequestError("締め支払(PERIODIC)では対象期間(periodStart/periodEnd)の指定が必要です");
      }
    }
  }

  async createPayment(body: CreatePaymentPayload) {
    await assertPartnerNotSuspended(this.scope.env.DB, body.partnerId);
    const itemReceiptSelections = body.itemReceipts ?? [];
    const manualItems = body.manualItems ?? [];
    this.validateCreatePayload(body, itemReceiptSelections, manualItems);

    const purchaseRecognitionRepo = new PurchaseRecognitionRepository(this.scope.env.DB);
    const targetRecognitions = await this.repo.findPurchaseRecognitionsByIds(
      body.purchaseRecognitionIds,
    );

    if (targetRecognitions.length !== body.purchaseRecognitionIds.length) {
      throw new NotFoundError("指定された仕入の一部が見つかりません");
    }
    for (const rec of targetRecognitions) {
      if (rec.status !== "APPROVED") {
        throw new BadRequestError(`仕入[${rec.id}]は承認済みではないため支払対象にできません`);
      }
      if (rec.paymentStatus === "PAID") {
        throw new BadRequestError(`仕入[${rec.id}]は既に支払済み(PAID)です`);
      }
      if (rec.partnerId !== body.partnerId) {
        throw new BadRequestError(`仕入[${rec.id}]の取引先が指定の支払先と一致しません`);
      }
    }

    // K-5-2: 紐づく発注が前払済み(isPaid=true)の仕入計上は、前渡金で相殺済みとして金額¥0の
    // 支払明細を作成する(実際の現金移動は発注の前払時点で完了済みのため)。仕訳側の簡易対応
    // (仕入の仕訳作成 buildJournalInput、全額前渡金充当とみなす)と整合させる方針
    const advanceOrderIds = targetRecognitions
      .map((rec) => rec.orderId)
      .filter((id): id is string => !!id);
    const prepaidOrders = await this.repo.findOrdersByIds(advanceOrderIds);
    const prepaidOrderIds = new Set(prepaidOrders.filter((o) => o.isPaid).map((o) => o.id));
    const recognitionLines = targetRecognitions.map((rec) => {
      const isAdvancePrepaid = !!rec.orderId && prepaidOrderIds.has(rec.orderId);
      return {
        id: rec.id,
        // 追加要望L-2-a: 赤伝(返品/値引/赤伝(訂正))は支払額から減算する(伝票自体は正の金額で保存)
        amount: isAdvancePrepaid ? 0 : signedAmount(rec.documentType, rec.totalAmount),
        taxAmount: isAdvancePrepaid ? 0 : signedAmount(rec.documentType, rec.taxAmount),
      };
    });

    const itemReceiptLines = await this.receiptLink.resolveItemReceiptLines(body.partnerId, itemReceiptSelections);

    // K-5-3: 完全手動入力行。amountは税込金額として直接使う(billing_itemsと異なり数量×単価の
    // 内訳計算は行わない)
    const manualLines = manualItems.map((item) => ({
      itemName: item.itemName,
      amount: item.amount,
      taxAmount: item.taxAmount ?? 0,
    }));

    const opId = await this.scope.operatorId();
    const paymentId = await resolveConfiguredDocumentId(
      this.scope.env,
      "payment",
      (id) => this.repo.existsHeader(id),
      null,
    );

    const totalAmount =
      recognitionLines.reduce((s, line) => s + line.amount, 0) +
      itemReceiptLines.reduce((s, line) => s + line.amount, 0) +
      manualLines.reduce((s, line) => s + line.amount, 0);
    const taxAmount =
      recognitionLines.reduce((s, line) => s + line.taxAmount, 0) +
      itemReceiptLines.reduce((s, line) => s + line.taxAmount, 0) +
      manualLines.reduce((s, line) => s + line.taxAmount, 0);

    // BUG-142: 事前チェック後に別の支払が同じ仕入を確保していないか、確保(未払→支払済み)で確かめる
    // (billing の claimUnbilledInvoices と同じ方針)。仕入が無い(手入力・検収記録のみ)なら空で何もしない
    const claimedIds = await purchaseRecognitionRepo.claimUnpaidRecognitions(body.purchaseRecognitionIds);
    if (claimedIds.length !== new Set(body.purchaseRecognitionIds).size) {
      // 支払が作られなかったのに仕入だけPAIDで取り残されないよう、確保した仕入を未払へ戻す
      await this.repo.markRecognitionsAsUnpaid(claimedIds);
      throw new BadRequestError(
        "対象の仕入の一部が、他の操作により既に支払済みになっています。画面を更新して再度お試しください",
      );
    }

    // ヘッダと明細は1回のbatch(原子的)で登録する。失敗時にヘッダだけが残らない
    const itemRows: Parameters<PaymentRepository["insertHeaderWithItems"]>[1] = [];
    let sortOrder = 0;
    for (const line of recognitionLines) {
      itemRows.push({
        id: crypto.randomUUID(),
        paymentHeaderId: paymentId,
        purchaseRecognitionId: line.id,
        itemReceiptId: null,
        itemName: null,
        amount: line.amount,
        taxAmount: line.taxAmount,
        sortOrder: sortOrder++,
      });
    }
    for (const line of itemReceiptLines) {
      itemRows.push({
        id: crypto.randomUUID(),
        paymentHeaderId: paymentId,
        purchaseRecognitionId: null,
        itemReceiptId: line.id,
        itemName: null,
        amount: line.amount,
        taxAmount: line.taxAmount,
        sortOrder: sortOrder++,
      });
    }
    for (const line of manualLines) {
      itemRows.push({
        id: crypto.randomUUID(),
        paymentHeaderId: paymentId,
        purchaseRecognitionId: null,
        itemReceiptId: null,
        itemName: line.itemName,
        amount: line.amount,
        taxAmount: line.taxAmount,
        sortOrder: sortOrder++,
      });
    }

    try {
      await this.repo.insertHeaderWithItems(
        {
          id: paymentId,
          partnerId: body.partnerId,
          title: body.title || null,
          paymentDate: new Date(body.paymentDate),
          mode: body.mode,
          periodStart: body.periodStart ? new Date(body.periodStart) : null,
          periodEnd: body.periodEnd ? new Date(body.periodEnd) : null,
          status: "DRAFT",
          totalAmount,
          taxAmount,
          reconciledAmount: 0,
          reconciliationStatus: "UNRECONCILED",
          memo: body.memo || null,
          createdBy: opId,
          updatedBy: opId,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        itemRows,
      );
    } catch (err) {
      // 支払が作られなかったのに仕入だけPAIDで取り残されないよう、確保した仕入を未払へ戻す
      await this.repo.markRecognitionsAsUnpaid(claimedIds);
      throw err;
    }

    this.scope.recordAudit(
      "CREATE_PAYMENT", RESOURCE_KEY, paymentId, null, {
      id: paymentId,
      partnerId: body.partnerId,
      mode: body.mode,
      purchaseRecognitionIds: body.purchaseRecognitionIds,
      itemReceiptIds: itemReceiptLines.map((l) => l.id),
      manualItemCount: manualLines.length,
      totalAmount,
    },
    );

    return { success: true, message: "支払情報を新規登録しました", id: paymentId };
  }
}
