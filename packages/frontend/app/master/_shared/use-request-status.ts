import useSWR from "swr";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";

/** workflow-tasks/request-status の応答(申請が無い時は hasRequest: false, status: null) */
export type LatestRequestInfo = {
  hasRequest: boolean;
  requestId?: string;
  status: string | null;
  requestType?: string;
  applicantId?: string;
};

/**
 * 編集中のマスタの最新の承認申請(workflow-tasks/request-status)を読む。
 * url が null の間は読まず null を返す(読み込み中も null)。dependency(フォームの状態など)が変わると読み直す
 * (以前の useEffect の依存配列と同じ)。伝票と同じ DOCUMENT の preset(2秒以内の重複だけ防ぐ)。
 */
export function useLatestRequest(
  url: string | null,
  dependency: string,
): LatestRequestInfo | null {
  const { data } = useSWR<LatestRequestInfo>(
    url ? [url, dependency] : null,
    ([requestUrl]: [string, string]) => swrFetcher(requestUrl) as Promise<LatestRequestInfo>,
    {
      // 別の申請へ切り替えた時は、前の申請の状態を一瞬も表示しない(読み込み中は null)
      ...DOCUMENT_SWR_OPTIONS,
      onError: (err: unknown) => console.error("最新の申請状態の取得に失敗しました", err),
    },
  );
  return url ? (data ?? null) : null;
}

/** 最新申請の状態だけが必要な画面向けの後方互換ラッパー */
export function useRequestStatus(url: string | null, dependency: string): string | null {
  return useLatestRequest(url, dependency)?.status ?? null;
}

/**
 * 「承認済みでも申請中でもない仮登録行」を REGISTER(新規登録の承認)で申請すべきかを判定する。
 * - 行の状態が temporary でない → false(従来どおり UPDATE)
 * - 申請が一度も無い仮登録行 → true
 * - 最新の申請が REGISTER で、承認済み(APPROVED)でも審査中(PENDING)でもない(差戻し・取消など) → true
 * - 最新申請の状態が不明(読み込み中: latest が null) → false(従来どおり UPDATE)
 */
export function shouldUseRegisterRequest(
  rowStatus: string | null | undefined,
  latest: LatestRequestInfo | null,
): boolean {
  if (rowStatus !== "temporary" || !latest) return false;
  if (!latest.hasRequest) return true;
  return (
    latest.requestType === "REGISTER" &&
    latest.status !== "APPROVED" &&
    latest.status !== "PENDING"
  );
}

/**
 * 編集送信時に REGISTER / UPDATE を決める(送信直前に最新の申請を読み直す)。
 * 仮登録以外は申請状態を読まず UPDATE。判定ルールは shouldUseRegisterRequest に従う。
 * 応答が null の場合は「申請なし」として扱う(従来の各フックの挙動と同じ)。
 */
export async function pickEditRequestType(
  rowStatus: string | null | undefined,
  requestStatusUrl: string,
): Promise<"UPDATE" | "REGISTER"> {
  if (rowStatus !== "temporary") return "UPDATE";
  const latest =
    (await apiFetch<LatestRequestInfo | null>(requestStatusUrl, {
      defaultErrorMessage: "承認申請の状態の確認に失敗しました",
    })) ?? { hasRequest: false, status: null };
  return shouldUseRegisterRequest(rowStatus, latest) ? "REGISTER" : "UPDATE";
}
