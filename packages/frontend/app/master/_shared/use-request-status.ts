import useSWR from "swr";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../_shared/data/swr-presets";

/**
 * 編集中のマスタの承認申請の状態(workflow-tasks/request-status)を読む。
 * url が null の間は読まず null を返す。dependency(フォームの状態など)が変わると読み直す
 * (以前の useEffect の依存配列と同じ)。伝票と同じ DOCUMENT の preset(2秒以内の重複だけ防ぐ)。
 */
export function useRequestStatus(url: string | null, dependency: string): string | null {
  const { data } = useSWR<{ status: string }>(
    url ? [url, dependency] : null,
    ([requestUrl]: [string, string]) => swrFetcher(requestUrl) as Promise<{ status: string }>,
    {
      // 別の申請へ切り替えた時は、前の申請の状態を一瞬も表示しない(読み込み中は null)
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err: unknown) => console.error("最新の申請状態の取得に失敗しました", err),
    },
  );
  return url ? (data?.status ?? null) : null;
}
