import type { SWRConfiguration } from "swr";
import { MASTER_SWR_OPTIONS } from "../data/swr-presets";

/**
 * 選択肢に使うマスタを読む useSWR の共通オプション(MASTER の preset・5分)。
 * 失敗時は console.error に出す。画面への表示は useMasterLoadErrors と MasterLoadErrorNotice で行う。
 * @param label マスタの表示名(例: "取引先マスタ")。console のメッセージにも使う
 */
export function masterSwrOptions(label: string): SWRConfiguration {
  return {
    ...MASTER_SWR_OPTIONS,
    onError: (error: unknown) => console.error(`${label}の取得に失敗しました`, error),
  };
}
