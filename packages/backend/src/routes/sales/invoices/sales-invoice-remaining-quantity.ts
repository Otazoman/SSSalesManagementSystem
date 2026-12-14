import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { roundQuantity } from "../../../platform/quantity/quantity";
import { fetchInChunks } from "../../../platform/repository/chunked-fetch";
import type { SalesInvoiceRepository } from "./sales-invoice.repository";

// BUG-141: 売上の残数量の検証。登録・更新・承認確定(直接確定・承認の反映)・CSV取込で、この1つの処理を使う。
// - 対象は SALE だけ。RETURN/DISCOUNT/CORRECTION は数量消込の対象外(CSVで承認される RETURN は承認済みの合計から引く)
// - 同じ受注明細の行は、伝票の中で合算してから比べる(TSK-015 の小数3桁に丸める)
// - 基準は会社設定(is_sales_invoice_requires_shipment)。サービス品目・直接入力の明細は受注数量を基準にする(BUG-065)
// - 承認済みの数量は、excludeInvoiceIds の売上を数えない(再保存・上書き・承認確定で自分自身を除く)
// 読み取りは受注明細・サービス品目・出荷・承認済みの売上をまとめて行う(D1 の問い合わせ数の上限のため、行ごとに読まない)

export type SalesRemainingReader = Pick<
  SalesInvoiceRepository,
  | "findSalesOrderItemsByIds"
  | "findServiceItemIds"
  | "getShippedQuantitiesByOrderItemIds"
  | "getInvoicedQuantitiesByOrderItemIds"
>;

export interface SalesRemainingDocument {
  /** 売上番号(CSVの確認のエラーの先頭に付ける。単独の伝票の検証では空でよい) */
  id: string;
  documentType: string;
  items: ReadonlyArray<{ sourceOrderItemId?: string | null; quantity: number }>;
  /** CSV: この取込で承認済みになる伝票。承認済みの合計として、残数量と比べる */
  approvedByThisWrite?: boolean;
}

export interface SalesRemainingCheckOptions {
  /** 承認済みの数量を数えない売上番号(自分自身・CSVで上書きする売上) */
  excludeInvoiceIds?: readonly string[];
  /** 受注明細が見つからない時: "error" は 404、"skip" はその明細を検証の対象から外す(CSV) */
  missingOrderItem: "error" | "skip";
}

export interface SalesRemainingViolation {
  /** 超過の原因になった売上番号 */
  invoiceIds: string[];
  message: string;
}

// 伝票ごとに、同じ受注明細の行を合算する(丸めは TSK-015 と同じ)
function sumLinesByOrderItem(items: SalesRemainingDocument["items"]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const item of items) {
    if (!item.sourceOrderItemId) continue;
    sums.set(item.sourceOrderItemId, roundQuantity((sums.get(item.sourceOrderItemId) ?? 0) + Number(item.quantity)));
  }
  return sums;
}

// 残数量の検証の本体。違反を全部返す(違反が無ければ空配列)。書き込みは行わない
export async function findSalesRemainingViolations(
  repo: SalesRemainingReader,
  settings: { is_sales_invoice_requires_shipment?: unknown } | null | undefined,
  documents: readonly SalesRemainingDocument[],
  options: SalesRemainingCheckOptions,
): Promise<SalesRemainingViolation[]> {
  const excludeInvoiceIds = options.excludeInvoiceIds ?? [];
  // 伝票ごとの合算。SALE は1件ずつ比べ、承認される SALE/RETURN は承認済みの合計に加える
  // (RETURN は承認される時だけ数える。登録・更新の RETURN は対象外)
  const linesOf = documents.map((doc) => ({
    doc,
    sums:
      doc.documentType === "SALE" || (doc.documentType === "RETURN" && doc.approvedByThisWrite)
        ? sumLinesByOrderItem(doc.items)
        : new Map<string, number>(),
  }));
  const orderItemIds = [...new Set(linesOf.flatMap(({ sums }) => [...sums.keys()]))];
  if (orderItemIds.length === 0) return [];

  const orderItems = new Map((await repo.findSalesOrderItemsByIds(orderItemIds)).map((item) => [item.id, item]));
  for (const orderItemId of orderItemIds) {
    if (!orderItems.has(orderItemId) && options.missingOrderItem === "error") {
      throw new NotFoundError(`受注明細が見つかりません: ${orderItemId}`);
    }
  }
  const foundIds = orderItemIds.filter((id) => orderItems.has(id));
  if (foundIds.length === 0) return [];

  const requiresShipment = settings?.is_sales_invoice_requires_shipment === true;
  const serviceItemIds = requiresShipment
    ? await repo.findServiceItemIds(foundIds.map((id) => orderItems.get(id)!.itemId))
    : new Set<string>();
  // 出荷済数量を基準にする明細(設定が出荷済数量基準・直接入力でなく・サービス品目でない)
  const fulfilledIds = new Set(
    requiresShipment
      ? foundIds.filter((id) => {
          const item = orderItems.get(id)!;
          return item.inputType !== "DIRECT" && !serviceItemIds.has(item.itemId ?? "");
        })
      : [],
  );
  const shippedRows =
    fulfilledIds.size > 0 ? await fetchInChunks([...fulfilledIds], (chunk) => repo.getShippedQuantitiesByOrderItemIds(chunk)) : [];
  const shippedByOrderItem = new Map<string, number>(shippedRows.map((r) => [r.salesOrderItemId ?? "", r.shippedQuantity]));
  const invoicedByOrderItem = await repo.getInvoicedQuantitiesByOrderItemIds(foundIds, excludeInvoiceIds);

  const remainingOf = (orderItemId: string) => {
    const item = orderItems.get(orderItemId)!;
    const usesFulfilled = fulfilledIds.has(orderItemId);
    const basisQuantity = usesFulfilled ? shippedByOrderItem.get(orderItemId) || 0 : item.quantity;
    // TSK-015: 残数量は小数3桁に丸めて比べる
    const remaining = roundQuantity(basisQuantity - (invoicedByOrderItem.get(orderItemId) || 0));
    return { remaining, basisLabel: usesFulfilled ? "出荷済数量" : "受注数量" };
  };

  const violations: SalesRemainingViolation[] = [];
  // 伝票ごとの超過(同じ伝票・受注明細の組は、承認される合計の検証では重ねて報告しない)
  const violatedKeys = new Set<string>();
  for (const { doc, sums } of linesOf) {
    if (doc.documentType !== "SALE") continue;
    for (const [orderItemId, quantity] of sums) {
      if (!orderItems.has(orderItemId)) continue;
      const { remaining, basisLabel } = remainingOf(orderItemId);
      if (quantity > remaining) {
        violatedKeys.add(`${doc.id}\u0000${orderItemId}`);
        violations.push({
          invoiceIds: doc.id ? [doc.id] : [],
          message: `受注明細[${orderItemId}]の残数量(${remaining}、基準: ${basisLabel})を超えています(指定数量: ${quantity}、超過: ${roundQuantity(quantity - remaining)})`,
        });
      }
    }
  }

  // CSV: この取込で承認される伝票の数量を、受注明細ごとに合計する(承認済みの RETURN は引く)
  const approvedNet = new Map<string, { net: number; invoiceIds: string[] }>();
  for (const { doc, sums } of linesOf) {
    if (!doc.approvedByThisWrite || (doc.documentType !== "SALE" && doc.documentType !== "RETURN")) continue;
    const sign = doc.documentType === "SALE" ? 1 : -1;
    for (const [orderItemId, quantity] of sums) {
      if (!orderItems.has(orderItemId)) continue;
      const entry = approvedNet.get(orderItemId) ?? { net: 0, invoiceIds: [] };
      entry.net = roundQuantity(entry.net + sign * quantity);
      if (doc.documentType === "SALE" && doc.id && !entry.invoiceIds.includes(doc.id)) entry.invoiceIds.push(doc.id);
      approvedNet.set(orderItemId, entry);
    }
  }
  for (const [orderItemId, { net, invoiceIds }] of approvedNet) {
    const { remaining, basisLabel } = remainingOf(orderItemId);
    if (net <= remaining) continue;
    // 1件ずつでも超えている伝票は、上の伝票ごとの超過で報告済み
    if (invoiceIds.some((id) => violatedKeys.has(`${id}\u0000${orderItemId}`))) continue;
    violations.push({
      invoiceIds,
      message: `受注明細[${orderItemId}]の承認される売上の合計(指定数量: ${net})が残数量(${remaining}、基準: ${basisLabel})を超えています(超過: ${roundQuantity(net - remaining)})`,
    });
  }
  return violations;
}

// 単独の伝票の検証(登録・更新・承認確定)。違反があれば 400 にする。違反の文言は残数量の文言そのまま(messagePrefix を前に付ける)
export async function assertSalesRemainingQuantities(
  repo: SalesRemainingReader,
  settings: { is_sales_invoice_requires_shipment?: unknown } | null | undefined,
  document: SalesRemainingDocument,
  options: { excludeInvoiceIds?: readonly string[]; messagePrefix?: string } = {},
) {
  const [first] = await findSalesRemainingViolations(repo, settings, [document], {
    excludeInvoiceIds: options.excludeInvoiceIds,
    missingOrderItem: "error",
  });
  if (first) throw new BadRequestError(`${options.messagePrefix ?? ""}${first.message}`);
}
