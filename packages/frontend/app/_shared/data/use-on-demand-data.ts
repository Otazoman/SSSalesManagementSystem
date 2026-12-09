"use client";

// 操作の時に読む GET(モーダルを開いた時の候補一覧・選んだ伝票の明細・画面の操作で出す在庫など)の読み込み(SWR)。
// key は API の URL(クエリを含む文字列)。読まない時は null を渡す(モーダルを閉じている時・まだ選んでいない時)。
// 従来の「開くたび・選ぶたびに読み直す」動きに合わせ、重複防止は行わない(dedupingInterval: 0)。
// 読み込み中(loading)は、キャッシュに前の値があっても、この部品でその key の読み込みが終わるまで true を返す。
// key が null に変わった時は読み終わった記録を忘れるため、開き直しで前の値を読み込み済みとして出さない。
// キャッシュの決まりは swr-presets.ts の先頭を参照。
import { useState } from "react";
import useSWR, { type SWRConfiguration } from "swr";
import { apiFetch } from "../hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "./swr-presets";
import { swrFetcher } from "./swr-provider";

export interface UseOnDemandDataOptions {
  /** 失敗時の既定の文言(Backend の message が無い時に使う)。指定が無ければ swrFetcher と同じ */
  defaultErrorMessage?: string;
  /** 失敗した時に呼ばれる(console への出力に使う。effect の中で state を更新しないため、ここで扱う) */
  onError?: (error: unknown) => void;
  /**
   * true なら、この部品(hook の実体)の中で一度読んだ key は使い回し、読み直さない(変わらない記録の詳細向け)。
   * 別の画面を開き直した時(部品が作り直された時)は、キャッシュがあっても読み直す(従来の state と同じ範囲)。
   * 既定は開くたびに読む。
   */
  reuseCache?: boolean;
  /** 読み方を差し替える(既定は key の URL を apiFetch で読む)。例: 番号・件名の両方で探す補助関数 */
  fetcher?: (key: string) => Promise<unknown>;
}

/** DOCUMENT の設定を土台にし、重複防止だけ 0 にする(開くたびに読むため) */
const ON_DEMAND_OPTIONS: SWRConfiguration = {
  ...DOCUMENT_SWR_OPTIONS,
  dedupingInterval: 0,
};

/**
 * 操作の時に読む GET の hook。
 * data は読み込み前・失敗時・key が null の時は undefined。error は失敗した時の Error。
 * loading は読み込み中(key が null の時は false)。mutate は同じ key を読み直す(保存の後などに使う)。
 * 注意: loading が true の間の data は前の値(キャッシュ)の可能性があるため、画面は loading を見てから data を出す。
 */
export function useOnDemandData<T>(key: string | null, options: UseOnDemandDataOptions = {}) {
  const { defaultErrorMessage, onError, reuseCache = false, fetcher: customFetcher } = options;
  const fetcher =
    customFetcher ??
    (defaultErrorMessage
      ? (url: string) => apiFetch<unknown>(url, { defaultErrorMessage })
      : swrFetcher);

  // 通常: 読み終わった key(この部品で)。SWR の isValidating は、開き直し・key の変更の最初の描画ではまだ false のため、
  // キャッシュの前の値を読み込み済みと取り違えないよう、ここで覚える。key が null になったら忘れる。
  const [completedKey, setCompletedKey] = useState<string | null>(null);
  const [trackedKey, setTrackedKey] = useState<string | null>(key);
  if (key !== trackedKey) {
    setTrackedKey(key);
    if (key === null) setCompletedKey(null);
  }
  // reuseCache 用: この部品の中で読み終わった key(部品が生きている間だけ覚える)
  const [settledKeys, setSettledKeys] = useState<string[]>([]);
  const reuseHit = reuseCache && key !== null && settledKeys.includes(key);

  const { data, error, isValidating, mutate } = useSWR(key, fetcher, {
    ...ON_DEMAND_OPTIONS,
    // 使い回す key は読まない。それ以外は、キャッシュがあっても読む
    revalidateIfStale: !reuseHit,
    onSuccess: (_value: unknown, successKey: string) => {
      setCompletedKey(successKey);
      setSettledKeys((prev) => (prev.includes(successKey) ? prev : [...prev, successKey]));
    },
    onError: (err: unknown, errorKey: string) => {
      setCompletedKey(errorKey);
      // 失敗した key は使い回さない(次に開いた時に読み直す)。settledKeys には入れない
      onError?.(err);
    },
  });
  // 読み込み中: 今の key をまだこの部品で読み終わっていない間(キャッシュの値があっても)
  // 使い回す key(reuseHit)は読み終わっているものとして扱う。失敗した key は読み終わった扱い(画面は error を出す)
  const readHere = reuseHit || completedKey === key;
  const loading = key !== null && (isValidating || !readHere);
  return {
    data: data as T | undefined,
    error: error as unknown,
    loading,
    mutate,
  };
}
