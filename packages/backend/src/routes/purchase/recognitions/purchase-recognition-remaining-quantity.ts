import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import type { PurchaseRecognitionRepository } from "./purchase-recognition.repository";

// BUG-141: 仕入の残数量の検証。登録・更新・承認確定(直接確定・承認の反映)・CSV取込で、この1つの処理を使う(purchase-recognition-remaining-quantity.ts と対称)。
// - 対象は PURCHASE だけ。RETURN/DISCOUNT/CORRECTION は数量消込の対象外(CSVで承認される RETURN は承認済みの合計から引く)
// - 同じ発注明細の行は、伝票の中で合算してから比べる(TSK-015 の小数3桁に丸める)
// - 基準は会社設定(is_purchase_recognition_requires_receipt)。サービス品目・直接入力の明細は発注数量を基準にする(BUG-065)
// - 承認済みの数量は、excludeRecognitionIds の仕入を数えない(再保存・上書き・承認確定で自分自身を除く)
// 読み取りは発注明細・サービス品目・入荷・承認済みの仕入をまとめて行う(D1 の問い合わせ数の上限のため、行ごとに読まない)

export type PurchaseRemainingReader = Pick<
  PurchaseRecognitionRepository,
  | "findOrderItemsByIds"
  | "findServiceItemIds"
  | "getReceivedQuantitiesByOrderItemIds"
  | "getRecognizedQuantitiesByOrderItemIds"
>;

export interface PurchaseRemainingDocument {
  /** 仕入番号(CSVの確認のエラーの先頭に付ける。単独の伝票の検証では空でよい) */
  id: string;
  documentType: string;
  items: ReadonlyArray<{ sourceOrderItemId?: string | null; quantity: number }>;
  /** CSV: この取込で承認済みになる伝票。承認済みの合計として、残数量と比べる */
  approvedByThisWrite?: boolean;
}

export interface PurchaseRemainingCheckOptions {
  /** 承認済みの数量を数えない仕入番号(自分自身・CSVで上書きする仕入) */
  excludeRecognitionIds?: readonly string[];
  /** 発注明細が見つからない時: "error" は 404、"skip" はその明細を検証の対象から外す(CSV) */
  missingOrderItem: "error" | "skip";
}

export interface PurchaseRemainingViolation {
  /** 超過の原因になった仕入番号 */
  recognitionIds: string[];
  message: string;
}

// 伝票ごとに、同じ発注明細の行を合算する(丸めは TSK-015 と同じ)
function sumLinesByOrderItem(items: PurchaseRemainingDocument["items"]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const item of items) {
    if (!item.sourceOrderItemId) continue;
    sums.set(item.sourceOrderItemId, roundQuantity((sums.get(item.sourceOrderItemId) ?? 0) + Number(item.quantity)));
  }
  return sums;
}

// 残数量の検証の本体。違反を全部返す(違反が無ければ空配列)。書き込みは行わない
export async function findPurchaseRemainingViolations(
  repo: PurchaseRemainingReader,
  settings: { is_purchase_recognition_requires_receipt?: unknown } | null | undefined,
  documents: readonly PurchaseRemainingDocument[],
  options: PurchaseRemainingCheckOptions,
): Promise<PurchaseRemainingViolation[]> {
  const excludeRecognitionIds = options.excludeRecognitionIds ?? [];
  // 伝票ごとの合算。PURCHASE は1件ずつ比べ、承認される PURCHASE/RETURN は承認済みの合計に加える
  // (RETURN は承認される時だけ数える。登録・更新の RETURN は対象外)
  const linesOf = documents.map((doc) => ({
    doc,
    sums:
      doc.documentType === "PURCHASE" || (doc.documentType === "RETURN" && doc.approvedByThisWrite)
        ? sumLinesByOrderItem(doc.items)
        : new Map<string, number>(),
  }));
  const orderItemIds = [...new Set(linesOf.flatMap(({ sums }) => [...sums.keys()]))];
  if (orderItemIds.length === 0) return [];

  const orderItems = new Map((await repo.findOrderItemsByIds(orderItemIds)).map((item) => [item.id, item]));
  for (const orderItemId of orderItemIds) {
    if (!orderItems.has(orderItemId) && options.missingOrderItem === "error") {
      throw new NotFoundError(`発注明細が見つかりません: ${orderItemId}`);
    }
  }
  const foundIds = orderItemIds.filter((id) => orderItems.has(id));
  if (foundIds.length === 0) return [];

  const requiresReceipt = settings?.is_purchase_recognition_requires_receipt === true;
  const serviceItemIds = requiresReceipt
    ? await repo.findServiceItemIds(foundIds.map((id) => orderItems.get(id)!.itemId))
    : new Set<string>();
  // 入荷済数量を基準にする明細(設定が入荷済数量基準・直接入力でなく・サービス品目でない)
  const fulfilledIds = new Set(
    requiresReceipt
      ? foundIds.filter((id) => {
          const item = orderItems.get(id)!;
          return item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId ?? "");
        })
      : [],
  );
  const receivedRows =
    fulfilledIds.size > 0 ? await fetchInChunks([...fulfilledIds], (chunk) => repo.getReceivedQuantitiesByOrderItemIds(chunk)) : [];
  const receivedByOrderItem = new Map<string, number>(receivedRows.map((r) => [r.orderItemId ?? "", r.receivedQuantity]));
  const recognizedByOrderItem = await repo.getRecognizedQuantitiesByOrderItemIds(foundIds, excludeRecognitionIds);

  const remainingOf = (orderItemId: string) => {
    const item = orderItems.get(orderItemId)!;
    const usesFulfilled = fulfilledIds.has(orderItemId);
    const basisQuantity = usesFulfilled ? receivedByOrderItem.get(orderItemId) || 0 : item.quantity;
    // TSK-015: 残数量は小数3桁に丸めて比べる
    const remaining = roundQuantity(basisQuantity - (recognizedByOrderItem.get(orderItemId) || 0));
    return { remaining, basisLabel: usesFulfilled ? "入荷済数量" : "発注数量" };
  };

  const violations: PurchaseRemainingViolation[] = [];
  // 伝票ごとの超過(同じ伝票・発注明細の組は、承認される合計の検証では重ねて報告しない)
  const violatedKeys = new Set<string>();
  for (const { doc, sums } of linesOf) {
    if (doc.documentType !== "PURCHASE") continue;
    for (const [orderItemId, quantity] of sums) {
      if (!orderItems.has(orderItemId)) continue;
      const { remaining, basisLabel } = remainingOf(orderItemId);
      if (quantity > remaining) {
        violatedKeys.add(`${doc.id}\u0000${orderItemId}`);
        violations.push({
          recognitionIds: doc.id ? [doc.id] : [],
          message: `発注明細[${orderItemId}]の残数量(${remaining}、基準: ${basisLabel})を超えています(指定数量: ${quantity}、超過: ${roundQuantity(quantity - remaining)})`,
        });
      }
    }
  }

  // CSV: この取込で承認される伝票の数量を、発注明細ごとに合計する(承認済みの RETURN は引く)
  const approvedNet = new Map<string, { net: number; recognitionIds: string[] }>();
  for (const { doc, sums } of linesOf) {
    if (!doc.approvedByThisWrite || (doc.documentType !== "PURCHASE" && doc.documentType !== "RETURN")) continue;
    const sign = doc.documentType === "PURCHASE" ? 1 : -1;
    for (const [orderItemId, quantity] of sums) {
      if (!orderItems.has(orderItemId)) continue;
      const entry = approvedNet.get(orderItemId) ?? { net: 0, recognitionIds: [] };
      entry.net = roundQuantity(entry.net + sign * quantity);
      if (doc.documentType === "PURCHASE" && doc.id && !entry.recognitionIds.includes(doc.id)) entry.recognitionIds.push(doc.id);
      approvedNet.set(orderItemId, entry);
    }
  }
  for (const [orderItemId, { net, recognitionIds }] of approvedNet) {
    const { remaining, basisLabel } = remainingOf(orderItemId);
    if (net <= remaining) continue;
    // 1件ずつでも超えている伝票は、上の伝票ごとの超過で報告済み
    if (recognitionIds.some((id) => violatedKeys.has(`${id}\u0000${orderItemId}`))) continue;
    violations.push({
      recognitionIds,
      message: `発注明細[${orderItemId}]の承認される仕入の合計(指定数量: ${net})が残数量(${remaining}、基準: ${basisLabel})を超えています(超過: ${roundQuantity(net - remaining)})`,
    });
  }
  return violations;
}

// 単独の伝票の検証(登録・更新・承認確定)。違反があれば 400 にする。違反の文言は残数量の文言そのまま(messagePrefix を前に付ける)
export async function assertPurchaseRemainingQuantities(
  repo: PurchaseRemainingReader,
  settings: { is_purchase_recognition_requires_receipt?: unknown } | null | undefined,
  document: PurchaseRemainingDocument,
  options: { excludeRecognitionIds?: readonly string[]; messagePrefix?: string } = {},
) {
  const [first] = await findPurchaseRemainingViolations(repo, settings, [document], {
    excludeRecognitionIds: options.excludeRecognitionIds,
    missingOrderItem: "error",
  });
  if (first) throw new BadRequestError(`${options.messagePrefix ?? ""}${first.message}`);
}
