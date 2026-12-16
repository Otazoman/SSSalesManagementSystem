import { PaymentRepository } from "./payment.repository";
import type { RequestScope } from "../../../platform/http/request-scope";
import { CreatePaymentPayload } from "./payment.schema";
import { ReceiptsRepository } from "../../inventory/receipts/receipts.repository";
import { computeDocumentTotals } from "report-renderer/compute-quote-amount-breakdown";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import type { TaxRoundingMode } from "report-renderer/compute-tax-amounts";
import { getTaxRoundingMode } from "../../../platform/tax/get-tax-rounding-mode";

// 役割: 検収記録の明細からの支払金額の計算と、検収記録の候補の一覧
export class PaymentReceiptLinkService {
  private repo: PaymentRepository;
  private scope: RequestScope;

  constructor(repo: PaymentRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // K-5-1: item_receipt_items(発注紐付き、unitPrice/taxCategoryCode込み)から税込金額・税額を
  // 算出する共通処理。resolveItemReceiptLines/listCandidateItemReceipts両方から使う
  private computeReceiptAmount(
    items: { unitPrice: number | null; receivedQuantity: number; taxCategoryCode: string | null }[],
    taxCategoryRates: Map<string, number>,
    roundingMode: TaxRoundingMode,
  ) {
    const breakdownItems = items.map((i) => ({
      amount: (i.unitPrice ?? 0) * i.receivedQuantity,
      taxCategoryCode: i.taxCategoryCode,
    }));
    const { totalAmount: amount, taxAmount } = computeDocumentTotals(breakdownItems, taxCategoryRates, roundingMode);
    return { amount, taxAmount };
  }

  // K-5-1: 検収記録(item_receipt_headers)の対象検証+金額算出。発注紐付き(item_receipt_items全件が
  // order_items経由で単価を持つ)の場合のみ自動計算し、発注非依存の検収は呼び出し元が指定した
  // amount/taxAmountをそのまま使う(ユーザー確認済み方針)
  async resolveItemReceiptLines(
    partnerId: string,
    selections: NonNullable<CreatePaymentPayload["itemReceipts"]>,
  ) {
    if (selections.length === 0) return [];

    const receiptsRepo = new ReceiptsRepository(this.scope.env.DB);
    const ids = selections.map((s) => s.id);
    const targetReceipts = await receiptsRepo.findReceiptHeadersByIds(ids);
    if (targetReceipts.length !== ids.length) {
      throw new NotFoundError("指定された検収記録の一部が見つかりません");
    }
    const alreadyUsedIds = await this.repo.findUsedItemReceiptIds(ids);
    const taxCategoryRates = await receiptsRepo.findTaxCategoryRates();
    const roundingMode = await getTaxRoundingMode(this.scope.env.COMPANY_SETTINGS);
    // BUG-166: 検収記録ごとに明細を読むと件数に比例して増えるため、対象の検収記録の明細を1回でまとめて読み、検収記録ごとに分ける
    const allItems = await receiptsRepo.findItemsWithPricingByHeaderIds(ids);
    const itemsByReceiptId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      if (item.receiptHeaderId == null) continue; // 検収記録に紐づかない明細は、どの検収記録の対象にもならない
      itemsByReceiptId.set(item.receiptHeaderId, [...(itemsByReceiptId.get(item.receiptHeaderId) ?? []), item]);
    }

    const lines: { id: string; amount: number; taxAmount: number }[] = [];
    for (const receipt of targetReceipts) {
      if (receipt.status !== "APPROVED") {
        throw new BadRequestError(`検収記録[${receipt.id}]は承認済みではないため支払対象にできません`);
      }
      if (!receipt.partnerId) {
        throw new BadRequestError(`検収記録[${receipt.id}]には取引先が設定されていないため支払対象にできません`);
      }
      if (receipt.partnerId !== partnerId) {
        throw new BadRequestError(`検収記録[${receipt.id}]の取引先が指定の支払先と一致しません`);
      }
      if (alreadyUsedIds.has(receipt.id)) {
        throw new BadRequestError(`検収記録[${receipt.id}]は既に他の支払対象として選択済みです`);
      }

      // BUG-166: 上でまとめて読んだ明細を使う(findItemsWithPricingByHeaderIdと同じ明細)
      const items = itemsByReceiptId.get(receipt.id) ?? [];
      const allPriced = items.length > 0 && items.every((i) => i.unitPrice != null);

      if (allPriced) {
        const { amount, taxAmount } = this.computeReceiptAmount(items, taxCategoryRates, roundingMode);
        lines.push({ id: receipt.id, amount, taxAmount });
      } else {
        const selection = selections.find((s) => s.id === receipt.id)!;
        if (selection.amount == null || selection.taxAmount == null) {
          throw new BadRequestError(
            `検収記録[${receipt.id}]は発注に基づく単価情報を持たないため、amount/taxAmountを直接指定してください`,
          );
        }
        lines.push({ id: receipt.id, amount: selection.amount, taxAmount: selection.taxAmount });
      }
    }
    return lines;
  }

  // K-5-1: 支払作成モーダルの「検収から選択」タブ用候補一覧。承認済み・対象取引先・未使用
  // (他の支払からまだ参照されていない)の検収記録を返し、発注紐付きで金額が自動計算できるものは
  // computedAmount/computedTaxAmountを添えて返す(発注非依存の検収はrequiresManualAmount=trueとし、
  // フロント側で金額入力欄を表示する)
  async listCandidateItemReceipts(partnerId: string) {
    if (!partnerId) return [];

    const receiptsRepo = new ReceiptsRepository(this.scope.env.DB);
    const candidates = await receiptsRepo.findApprovedReceiptsByPartnerId(partnerId);
    if (candidates.length === 0) return [];

    const usedIds = await this.repo.findUsedItemReceiptIds(candidates.map((r) => r.id));
    const unused = candidates.filter((r) => !usedIds.has(r.id));
    if (unused.length === 0) return [];

    const taxCategoryRates = await receiptsRepo.findTaxCategoryRates();

    const roundingMode = await getTaxRoundingMode(this.scope.env.COMPANY_SETTINGS);

    // L-1-b: 同じ納品の仕入計上(purchase_recognition_receipts)が既に支払済みなら警告用に添える
    // (選択自体は可能。二重支払の意図的でない起票に気づけるようにするための表示のみ)
    const links = await this.repo.findLinkedRecognitionsByReceiptIds(unused.map((r) => r.id));
    const linksByReceiptId = new Map<string, typeof links>();
    for (const link of links) {
      const list = linksByReceiptId.get(link.itemReceiptId) ?? [];
      list.push(link);
      linksByReceiptId.set(link.itemReceiptId, list);
    }

    // BUG-161: 検収記録ごとに明細を1回ずつ読むとN+1になるため、候補の明細をまとめて1回で読む
    const itemsByReceiptId = new Map<string, Awaited<ReturnType<ReceiptsRepository["findItemsWithPricingByHeaderIds"]>>>();
    for (const item of await receiptsRepo.findItemsWithPricingByHeaderIds(unused.map((r) => r.id))) {
      if (!item.receiptHeaderId) continue;
      const list = itemsByReceiptId.get(item.receiptHeaderId) ?? [];
      list.push(item);
      itemsByReceiptId.set(item.receiptHeaderId, list);
    }

    return unused.map((receipt) => {
      const items = itemsByReceiptId.get(receipt.id) ?? [];
      const allPriced = items.length > 0 && items.every((i) => i.unitPrice != null);
      const linked = linksByReceiptId.get(receipt.id) ?? [];
      const linkedInfo = {
        linkedRecognitionIds: linked.map((l) => l.recognitionId),
        linkedRecognitionPaid: linked.some((l) => l.paymentStatus === "PAID"),
      };

      if (!allPriced) {
        return {
          id: receipt.id,
          partnerId: receipt.partnerId,
          receivedDate: receipt.receivedDate,
          supplierInvoiceNumber: receipt.supplierInvoiceNumber,
          computedAmount: null,
          computedTaxAmount: null,
          requiresManualAmount: true,
          ...linkedInfo,
        };
      }

      const { amount: computedAmount, taxAmount: computedTaxAmount } = this.computeReceiptAmount(
        items,
        taxCategoryRates,
        roundingMode,
      );

      return {
        id: receipt.id,
        partnerId: receipt.partnerId,
        receivedDate: receipt.receivedDate,
        supplierInvoiceNumber: receipt.supplierInvoiceNumber,
        computedAmount,
        computedTaxAmount,
        requiresManualAmount: false,
        ...linkedInfo,
      };
    });
  }
}
