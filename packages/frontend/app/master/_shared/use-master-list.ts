import useSWR from "swr";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../_shared/hooks/master-swr-options";

const NO_ITEMS: readonly never[] = [];

/**
 * マスタの選択肢(配列)を読む。url が null の間は読まず、空の配列を返す。
 * 読み込みは MASTER の preset(5分)。失敗時は label を console に出し、error と mutate を返す(画面の通知に使う)。
 */
export function useMasterList<T>(url: string | null, label: string) {
  const { data, error, mutate } = useSWR<T[]>(url, (key: string) => swrFetcher(key) as Promise<T[]>, masterSwrOptions(label));
  return {
    items: data ?? (NO_ITEMS as unknown as T[]),
    error: error as unknown,
    mutate,
  };
}
