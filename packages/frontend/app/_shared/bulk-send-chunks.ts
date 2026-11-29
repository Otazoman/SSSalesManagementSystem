import { ApiFetchError } from "./hooks/use-api-fetch";

/**
 * TSK-016: 一括のメール送信は、選んだ伝票を数件ずつに分けて、順にサーバーへ送る。
 * サーバーは伝票ごとに PDF・宛先を読み、送信待ちの記録を書くため(1件あたり約3〜8回)、1回の送信に伝票をまとめると、
 * Cloudflare の無料プランの上限(1回の呼び出しで D1 を使えるのは50回まで)を超えてしまう。
 * 一番重い指示書の案内メール(1件あたり約8回)でも45回以内に収まる件数にする
 */
export const BULK_SEND_CHUNK_SIZE = 4;

export type BulkSendResult = {
  message?: string;
  results?: Array<{ id: string; status: string; error?: string }>;
};

/** 伝票の一括メール(見積・受注・売上・請求・発注・納品書・検収書)の件数のメッセージ(サーバーと同じ文言) */
export function documentBulkSendMessage(results: NonNullable<BulkSendResult["results"]>): string {
  const failed = results.filter((r) => r.status === "FAILED").length;
  return `メールの一括送信を予約しました。(予約: ${results.length - failed}件 / 失敗: ${failed}件)`;
}

/**
 * ids を chunkSize 件ずつに分けて send で送り、結果を1回で送った時と同じ形にまとめる(1回で済む時は、その応答のまま)。
 * - 送り先の伝票が1件も無い(404)まとまりは、結果の無いまとまりとして続ける。全てのまとまりが 404 なら、その 404 のエラーにする
 *   (1回で送った時と同じ。対象の伝票が1件も無ければ 404)
 * - それ以外のエラーはそこで止める。それより前のまとまりで予約した件数があれば、エラーの文言に付ける
 */
export async function sendIdsInChunks<R extends BulkSendResult>(
  ids: string[],
  send: (ids: string[]) => Promise<R>,
  buildMessage: (results: NonNullable<BulkSendResult["results"]>) => string = documentBulkSendMessage,
  chunkSize: number = BULK_SEND_CHUNK_SIZE,
): Promise<R> {
  if (ids.length <= chunkSize) return send(ids);

  const responses: R[] = [];
  let notFound: unknown = null;
  for (let i = 0; i < ids.length; i += chunkSize) {
    try {
      responses.push(await send(ids.slice(i, i + chunkSize)));
    } catch (err: unknown) {
      if (err instanceof ApiFetchError && err.status === 404) {
        notFound ??= err;
        continue;
      }
      const reserved = responses.flatMap((r) => r.results ?? []).filter((r) => r.status !== "FAILED").length;
      if (reserved === 0 || !(err instanceof Error)) throw err;
      throw new Error(`${err.message}(それより前の${reserved}件は送信を予約済みです)`);
    }
  }
  if (responses.length === 0) throw notFound;

  const results = responses.flatMap((r) => r.results ?? []);
  return { ...responses[responses.length - 1], results, message: buildMessage(results) };
}
