import type { BulkPlanOrderResult } from "../_types";

/**
 * TSK-016: 出荷指示/出庫の一括作成は、プレビューも作成も、受注を1件ずつ順にサーバーへ送る。
 * サーバーは受注ごとに、出荷の残り・在庫を読み、出荷指示・出庫を作る(在庫の増減まで行う)ため、1回の送信に受注をまとめると、
 * Cloudflare の無料プランの上限(1回の呼び出しで D1 を使えるのは50回まで)を超えてしまう。
 * プレビューは受注ごとに別々に計算しているため、1件ずつ送っても結果は同じ。作成は、前の受注の出庫を書き込んだ後の在庫で計算する
 */
export type BulkExecuteOrderResult = {
  orderId: string;
  instruction: { status: "CREATED" | "FAILED"; headerId?: string; error?: string } | null;
  shipment: { status: "CREATED" | "FAILED"; headerId?: string; error?: string } | null;
};

/** 受注を1件ずつ送ってプレビューを集める */
export async function fetchBulkShipmentPlanOneByOne(
  orderIds: string[],
  send: (orderIds: string[]) => Promise<{ results: BulkPlanOrderResult[] }>,
): Promise<BulkPlanOrderResult[]> {
  const plans: BulkPlanOrderResult[] = [];
  for (const orderId of orderIds) plans.push(...(await send([orderId])).results);
  return plans;
}

/** 作成の件数のメッセージ(まとめて送った時のサーバーと同じ文言) */
export function bulkShipmentExecuteMessage(results: BulkExecuteOrderResult[]): string {
  const count = (pick: (r: BulkExecuteOrderResult) => BulkExecuteOrderResult["instruction"], status: string) =>
    results.filter((r) => pick(r)?.status === status).length;
  return `一括作成が完了しました(出荷指示: 成功${count((r) => r.instruction, "CREATED")}/失敗${count((r) => r.instruction, "FAILED")}、出庫: 成功${count((r) => r.shipment, "CREATED")}/失敗${count((r) => r.shipment, "FAILED")})`;
}

/**
 * 受注を1件ずつ送って作成し、件数のメッセージを返す。onProgress で何件目かを伝える。
 * 送信そのものが失敗した時は、そこで止め、それまでの件数を付けたエラーにする
 */
export async function executeBulkShipmentOneByOne(
  orderIds: string[],
  send: (orderIds: string[]) => Promise<{ results: BulkExecuteOrderResult[] }>,
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const results: BulkExecuteOrderResult[] = [];
  for (const [index, orderId] of orderIds.entries()) {
    onProgress?.(index + 1, orderIds.length);
    try {
      results.push(...(await send([orderId])).results);
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : "一括作成に失敗しました";
      if (index === 0) throw new Error(reason);
      throw new Error(`${reason}(${orderIds.length}件のうち${index + 1}件目で止まりました。それまでの結果: ${bulkShipmentExecuteMessage(results)})`);
    }
  }
  return bulkShipmentExecuteMessage(results);
}
