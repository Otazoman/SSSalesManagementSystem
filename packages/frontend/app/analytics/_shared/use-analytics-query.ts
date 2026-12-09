// 分析の集計(検索ボタンで読む結果)の読み込み(SWR)。
// 検索ボタンを押した時の条件の URL(検索条件を含む)を state に持ち、それを key にして読む。
import { useState } from "react";
import useSWR, { type SWRConfiguration } from "swr";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { DOCUMENT_SWR_OPTIONS } from "../../_shared/data/swr-presets";

/**
 * 分析の集計(検索・表示ボタンで読む結果)の SWR の設定。
 * 検索・表示のたびに読む。2秒の重複防止に当てると、条件をクリアした後に同じ条件で押しても読まず、
 * 従来の動作(押すたびに読む)と違うため、重複防止は行わない。
 */
export const ANALYTICS_RESULT_SWR_OPTIONS: SWRConfiguration = {
  ...DOCUMENT_SWR_OPTIONS,
  dedupingInterval: 0,
};

/**
 * 集計の読み込み。
 * run(url): 検索ボタンの押下。読む URL を決める。reset(): 条件のクリア(結果を消す・読まない)。
 * result は表示中の結果。新しい検索の読み込み中は前の結果を表示し続け(従来どおり)、
 * 成功した時だけ差し替える。失敗した時・条件をクリアした後は null。
 * error は失敗時のメッセージ(無ければ "")。loading は読み込み中。
 * defaultErrorMessage は、Backend の message が無い時に出す文言。
 */
export function useAnalyticsQuery<T>(defaultErrorMessage: string) {
  const [submittedUrl, setSubmittedUrl] = useState<string | null>(null);
  // 表示中の結果。読み込みの成功・失敗の時だけ変える(従来の useState 版と同じ)。
  // SWR の cache から取った値は使わないため、条件クリア後に前の結果が残らない
  const [shownResult, setShownResult] = useState<T | null>(null);
  const { error, data, isValidating, mutate } = useSWR<T>(
    submittedUrl,
    (url: string) => apiFetch<T>(url, { defaultErrorMessage }),
    {
      ...ANALYTICS_RESULT_SWR_OPTIONS,
      onSuccess: (value: T) => setShownResult(value),
      onError: () => setShownResult(null),
    },
  );

  const run = (url: string) => {
    // 同じ条件の再検索は、キャッシュを使わず読み直す(その間、前の結果を表示し続ける)
    if (url === submittedUrl) void mutate();
    else setSubmittedUrl(url);
  };

  const reset = () => {
    setShownResult(null);
    setSubmittedUrl(null);
  };

  // 読み込みの最中は、前の失敗のメッセージを出さない(従来は検索の開始時に消していた)
  const failed = error !== undefined && !isValidating;
  const loading = submittedUrl !== null && (isValidating || (data === undefined && error === undefined));

  return {
    result: submittedUrl !== null ? shownResult : null,
    error: failed ? (error instanceof Error ? error.message : defaultErrorMessage) : "",
    loading,
    run,
    reset,
  };
}
