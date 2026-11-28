import { PurchaseRecognitionRepository } from "./purchase-recognition.repository";
import { BadRequestError } from "../../../platform/http/http-error";

// BUG-050: 仕入の取引先が、元の発注(ヘッダーの発注番号・明細の発注明細)の仕入先と一致することを確認する。
// 画面の「発注から選択」で取引先が切り替わらず、別の仕入先宛ての仕入が保存できていたため、
// 登録・更新・CSV取込のいずれでも検証する。発注・発注明細が見つからない場合は既存の検証(残数量など)に任せる
export async function assertPurchaseOrderPartnerMatches(
  repo: Pick<PurchaseRecognitionRepository, "findOrderItemById" | "findOrderById">,
  partnerId: string | null,
  orderId: string | null | undefined,
  sourceOrderItemIds: Array<string | null | undefined>,
  label = "",
) {
  const orderIds = new Set<string>();
  if (orderId) orderIds.add(orderId);
  for (const orderItemId of sourceOrderItemIds) {
    if (!orderItemId) continue;
    const orderItem = await repo.findOrderItemById(orderItemId);
    if (orderItem?.orderId) orderIds.add(orderItem.orderId);
  }

  for (const id of orderIds) {
    const order = await repo.findOrderById(id);
    if (order && order.partnerId !== partnerId) {
      throw new BadRequestError(
        `${label}仕入の取引先[${partnerId ?? "未指定"}]が、発注[${id}]の仕入先[${order.partnerId}]と異なります`,
      );
    }
  }
}

/**
 * TSK-016: CSV の取込で、assertPurchaseOrderPartnerMatches が行ごとに DB を読まないように、全行の分の明細・伝票を最初にまとめて読み、
 * それを返すだけの読み取り(repo の代わりに assertPurchaseOrderPartnerMatches へ渡す)を作る。確かめる内容・順番は変わらない
 */
export async function prefetchPurchaseOrderPartnerLookups(
  repo: Pick<PurchaseRecognitionRepository, "findOrderItemsByIds" | "findOrdersByIds">,
  orderIds: Array<string | null | undefined>,
  sourceOrderItemIds: Array<string | null | undefined>,
): Promise<Pick<PurchaseRecognitionRepository, "findOrderItemById" | "findOrderById">> {
  const items = await repo.findOrderItemsByIds(sourceOrderItemIds.filter((id): id is string => !!id));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const allOrderIds = [...orderIds.filter((id): id is string => !!id), ...items.map((item) => item.orderId).filter((id): id is string => !!id)];
  const orderById = new Map((await repo.findOrdersByIds(allOrderIds)).map((order) => [order.id, order]));
  return {
    findOrderItemById: async (id: string) => (itemById.get(id) ?? null) as never, // repo と同じく、見つからなければ null
    findOrderById: async (id: string) => (orderById.get(id) ?? null) as never, // repo と同じく、見つからなければ null
  };
}
