import useSWR from "swr";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";

const NO_ITEMS: readonly never[] = [];

/**
 * マスタの選択肢(配列)を読む。url が null の間は読まず、空の配列を返す。
 * 読み込みは MASTER の preset(5分)。失敗時は errorMessage を console に出す(以前の useEffect 版と同じ)。
 */
export function useMasterList<T>(url: string | null, errorMessage: string): T[] {
  const { data } = useSWR<T[]>(url, (key: string) => swrFetcher(key) as Promise<T[]>, {
    ...MASTER_SWR_OPTIONS,
    onError: (error: unknown) => console.error(errorMessage, error),
  });
  return data ?? (NO_ITEMS as unknown as T[]);
}
