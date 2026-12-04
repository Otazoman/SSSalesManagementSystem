import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { PurchaseRecognitionPayload } from "./purchase-recognition.schema";
import { PurchaseRecognitionItemInput } from "./purchase-recognition-item-mapper";
import { NotFoundError, BadRequestError } from "../../../platform/http/http-error";
import { getCompanySettings } from "../../../platform/kv/company-settings-cache";
import { ORIGINAL_REQUIRED_DOCUMENT_TYPES } from "../../../platform/documents/red-slip";
import { roundQuantity } from "../../../platform/quantity/quantity";
import type { RequestScope } from "../../../platform/http/request-scope";

// 役割: 仕入の登録・更新の前の入力チェック(伝票種別・発注明細の残数量・検収記録の紐づけ)
export class PurchaseRecognitionSaveValidationService {
  private repo: PurchaseRecognitionRepository;
  private scope: RequestScope;

  constructor(repo: PurchaseRecognitionRepository, scope: RequestScope) {
    this.repo = repo;
    this.scope = scope;
  }

  // 取引先は必須(purchase_recognitions.partner_id は NOT NULL)。partnerId を優先し、旧名の supplierId も受ける。
  // 空(空白のみを含む)なら DB に書く前に 400 にする
  assertPartnerRequired(body: PurchaseRecognitionPayload) {
    const partnerId = body.partnerId || (body as { supplierId?: string | null }).supplierId || "";
    if (partnerId.trim() === "") {
      throw new BadRequestError("取引先を選択してください");
    }
  }

  // Item10: documentType(PURCHASE以外)ではoriginalRecognitionId(対象の元仕入)が必須
  validateDocumentType(body: PurchaseRecognitionPayload) {
    const documentType = body.documentType || "PURCHASE";
    // 追加要望L-2-a: 元伝票が必須なのは返品/値引のみ。赤伝(訂正)は元伝票なしの自由入力も可
    if ((ORIGINAL_REQUIRED_DOCUMENT_TYPES as readonly string[]).includes(documentType) && !body.originalRecognitionId) {
      throw new BadRequestError(
        `伝票種別「${documentType}」を起票するには対象となる元仕入伝票(originalRecognitionId)の指定が必要です`,
      );
    }
    return documentType;
  }

  // Item10: 発注明細単位で仕入を起こす場合の残数量検証。会社設定
  // (is_purchase_recognition_requires_receipt)により、発注数量基準/入荷済数量基準を切り替える。
  // PURCHASE以外(返品/値引/赤伝)は数量消込の対象外とする
  async validateRemainingQuantities(
    documentType: string,
    items: PurchaseRecognitionItemInput[],
  ) {
    if (documentType !== "PURCHASE") return;

    const targetItems = items.filter((item) => !!item.sourceOrderItemId);
    if (targetItems.length === 0) return;

    const settings = (await getCompanySettings(this.scope.env.COMPANY_SETTINGS)) ?? {};
    const requiresReceipt = settings.is_purchase_recognition_requires_receipt === true;

    const orderItemIds = targetItems.map((item) => item.sourceOrderItemId!);
    const [receivedRows, recognizedByOrderItem] = await Promise.all([
      requiresReceipt
        ? this.repo.getReceivedQuantitiesByOrderItemIds(orderItemIds)
        : Promise.resolve([]),
      this.repo.getRecognizedQuantitiesByOrderItemIds(orderItemIds),
    ]);
    const receivedByOrderItem = new Map(
      receivedRows.map((r) => [r.orderItemId, r.receivedQuantity]),
    );

    for (const item of targetItems) {
      const orderItemId = item.sourceOrderItemId!;
      const orderItem = await this.repo.findOrderItemById(orderItemId);
      if (!orderItem) {
        throw new NotFoundError(`発注明細が見つかりません: ${orderItemId}`);
      }

      // BUG-065: サービス品目(役務)は設定に関わらず発注数量を基準にする
      const usesFulfilled =
        requiresReceipt &&
        orderItem.inputType !== "DIRECT" &&
        !(await this.repo.findServiceItemIds([orderItem.itemId])).has(orderItem.itemId ?? "");
      const basisQuantity = usesFulfilled
        ? receivedByOrderItem.get(orderItemId) || 0
        : orderItem.quantity;
      const alreadyRecognized = recognizedByOrderItem.get(orderItemId) || 0;
      // TSK-015: 残数量は小数3桁に丸めて比べる
      const remaining = roundQuantity(basisQuantity - alreadyRecognized);

      if (item.quantity > remaining) {
        const basisLabel = usesFulfilled ? "入荷済数量" : "発注数量";
        throw new BadRequestError(
          `発注明細[${orderItemId}]の残数量(${remaining}、基準: ${basisLabel})を超えています(指定数量: ${item.quantity})`,
        );
      }
    }
  }

  // L-1-b: 対象検収の紐づけ先を検証し、保存すべきid一覧を返す(ヘッダ登録前に呼ぶ)。
  // 通常仕入(PURCHASE)のみ対象(返品/値引/赤伝は紐づけない=空)。存在しない検収は404、
  // 取引先が仕入先と異なる検収は400。receiptIds未指定(undefined)は「変更なし」としてundefinedを返す
  // (更新時は既存の紐づけを維持する)
  async resolveReceiptLinkIds(
    documentType: string,
    partnerId: string | null,
    receiptIds: string[] | undefined,
  ): Promise<string[] | undefined> {
    if (receiptIds === undefined) return undefined;
    const uniqueIds = documentType === "PURCHASE" ? [...new Set(receiptIds)] : [];
    if (uniqueIds.length === 0) return [];

    const receipts = await this.repo.findItemReceiptsByIds(uniqueIds);
    if (receipts.length !== uniqueIds.length) {
      throw new NotFoundError("指定された検収記録の一部が見つかりません");
    }
    for (const receipt of receipts) {
      if (receipt.partnerId && partnerId && receipt.partnerId !== partnerId) {
        throw new BadRequestError(`検収記録[${receipt.id}]の取引先が仕入の取引先と一致しません`);
      }
    }
    return uniqueIds;
  }
}
