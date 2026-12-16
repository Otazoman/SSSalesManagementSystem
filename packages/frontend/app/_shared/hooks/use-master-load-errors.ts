/** 読み込みに失敗したマスタの1件(画面への通知用) */
export interface MasterLoadFailure {
  /** 表示名(例: "取引先マスタ") */
  label: string;
  /** 再読み込み(useSWR の mutate を渡す) */
  retry: () => unknown;
}

/** useSWR の結果1件分。error は useSWR が返す error をそのまま渡す */
export interface MasterLoadSource {
  label: string;
  error: unknown;
  retry: () => unknown;
}

/**
 * 各マスタの useSWR の error を見て、失敗したものだけを返す。
 * SWR の error を直接使うため onError には依存しない。失敗が無ければ空配列。
 * 画面では <MasterLoadErrorNotice failures={...} /> に渡す。
 */
export function useMasterLoadErrors(sources: MasterLoadSource[]): MasterLoadFailure[] {
  return sources
    .filter((source) => Boolean(source.error))
    .map(({ label, retry }) => ({ label, retry }));
}
