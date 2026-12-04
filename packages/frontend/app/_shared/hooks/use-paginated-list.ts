import { useState, useCallback } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useDebouncedValue } from "./use-debounced-value";
import { ApiListResponse } from "../api/response-types";
import { apiFetch } from "./use-api-fetch";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../data/swr-presets";

interface UsePaginatedListOptions<TBody> {
  /** 会社設定`is_pagination_enabled`の値。falseの間はpage/limitを送らず従来通り全件取得する */
  paginationEnabled: boolean;
  /** 1ページの初期件数。Backend側`DEFAULT_LIMIT`（50件、platform/http/pagination.ts）に合わせる */
  defaultLimit?: number;
  /** falseの間はfetchしない（権限確認中など）。会社設定の確認中も false にして、二重に読まないようにする */
  enabled?: boolean;
  /**
   * false の場合、マウント時・検索条件変更時の自動フェッチを行わない
   * （audit-logs/mail-logs等、明示的な検索ボタン押下でのみ検索する画面向け）。
   * デフォルトtrue（従来通りの自動フェッチ）。
   */
  autoFetch?: boolean;
  /** GET: baseUrlにpage/limitをクエリ付与。POST: bodyにpage/limitをマージして送信 */
  method?: "GET" | "POST";
  /** method: "POST" の場合の検索条件本体（page/limitはこのhookが自動でマージする） */
  body?: TBody;
  /**
   * 読み込みのキャッシュの種類(swr-presets.ts)。既定は "document"(2秒以内の重複だけ防ぐ)。
   * "master": マスタ一覧向け。一度読んだ一覧は5分間、開き直しても読まない。
   */
  cachePreset?: "master" | "document";
}

type SortDirection = "asc" | "desc";

export interface SortKey {
  key: string;
  direction: SortDirection;
}

interface RefetchOverrides {
  page?: number;
  limit?: number;
  sortKeys?: SortKey[];
}

/** 読み込みの元になる条件(URL と POST の body の JSON。page/limit/sort は含まない) */
interface ListSource {
  url: string;
  bodyKey: string;
}

interface ListRequest<TBody> {
  method: "GET" | "POST";
  url: string;
  body: TBody | null;
  paginationEnabled: boolean;
  page: number;
  limit: number;
  sortKeys: SortKey[];
}

const NO_ITEMS: never[] = [];

/** SWR のキー。同じ一覧(URL のパス・method)の全ページ・全条件のキーに共通の接頭辞 */
function listKeyPrefix(method: "GET" | "POST", url: string): string {
  const queryIndex = url.indexOf("?");
  const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
  return `${method} ${path}\n`;
}

function listKey(
  method: "GET" | "POST",
  source: ListSource,
  paginationEnabled: boolean,
  page: number,
  limit: number,
  sortKeys: SortKey[],
): string {
  const queryIndex = source.url.indexOf("?");
  const query = queryIndex === -1 ? "" : source.url.slice(queryIndex + 1);
  return `${listKeyPrefix(method, source.url)}${JSON.stringify([
    query,
    source.bodyKey,
    paginationEnabled,
    page,
    limit,
    sortKeys,
  ])}`;
}

/**
 * 一覧の1回分の取得。URL・POST body の組み立ては、以前の usePaginatedList と同じ。
 * Backendが返す`{data, pagination}`エンベロープ・従来通りの配列レスポンスの両方を返す。
 */
async function requestList<T, TBody>(
  request: ListRequest<TBody>,
): Promise<T[] | ApiListResponse<T>> {
  const { method, url, body, paginationEnabled, page, limit, sortKeys } = request;
  // 追加要望J-1-a(複合ソート): 複数キーはカンマ区切りでsortBy/sortOrderに詰める
  // (`platform/http/sort.ts`のbuildOrderBy/applyInMemorySortがカンマ区切りをパースする)
  const sortParams =
    sortKeys.length > 0
      ? {
          sortBy: sortKeys.map((s) => s.key).join(","),
          sortOrder: sortKeys.map((s) => s.direction).join(","),
        }
      : undefined;

  if (method === "POST") {
    const postBody = {
      ...(body as object),
      ...(paginationEnabled ? { page, limit } : {}),
      ...(sortParams ?? {}),
    };
    return apiFetch<T[] | ApiListResponse<T>>(url, {
      method: "POST",
      json: postBody,
      defaultErrorMessage: "一覧の取得に失敗しました",
    });
  }

  const queryParts: string[] = [];
  if (paginationEnabled) {
    queryParts.push(`page=${page}`, `limit=${limit}`);
  }
  if (sortParams) {
    queryParts.push(
      `sortBy=${encodeURIComponent(sortParams.sortBy)}`,
      `sortOrder=${sortParams.sortOrder}`,
    );
  }
  const requestUrl =
    queryParts.length > 0
      ? `${url}${url.includes("?") ? "&" : "?"}${queryParts.join("&")}`
      : url;
  return apiFetch<T[] | ApiListResponse<T>>(requestUrl, {
    defaultErrorMessage: "一覧の取得に失敗しました",
  });
}

/**
 * 一覧系APIの page/limit 状態管理＋フェッチを1箇所に集約する共通hook。
 * 読み込みは SWR(useSWR)で行う。キャッシュの種類は cachePreset で選ぶ(swr-presets.ts を参照)。
 * Backendが返す`{data, pagination}`エンベロープ・従来通りの配列レスポンスの両方に対応する
 * （`paginationEnabled`が無効な間、Backendはpage/limit未指定時は配列をそのまま返す後方互換設計のため）。
 */
export function usePaginatedList<T, TBody = undefined>(
  baseUrl: string,
  {
    paginationEnabled,
    defaultLimit = 50,
    enabled = true,
    autoFetch = true,
    method = "GET",
    body,
    cachePreset = "document",
  }: UsePaginatedListOptions<TBody>,
) {
  const [page, setPageState] = useState(1);
  const [limit, setLimitState] = useState(defaultLimit);
  // 追加要望D(ヘッダクリックソート)。未設定の間は既存動作と完全に同じリクエストになる。
  // 追加要望J-1-a(複合ソート): 配列で複数キーを保持する。Shift+クリックで2番目以降のキーを追加する
  // (DataTable.tsxのヘッダクリックハンドラがe.shiftKeyをsetSortの第2引数として渡す)
  const [sortKeys, setSortKeysState] = useState<SortKey[]>([]);
  // autoFetch:false の画面の検索条件。検索(refetch)を実行した時点の URL・body を保持する
  const [manualSource, setManualSource] = useState<ListSource | null>(null);
  const { mutate } = useSWRConfig();

  // bodyはfeature側で毎レンダー新規オブジェクトとして渡されることが多いため、
  // 値の変化のみをキーに反映する（参照の変化では再読み込みしない）
  const latestBodyKey = method === "POST" ? JSON.stringify(body ?? null) : "";

  // BUG-031: 入力するとすぐ絞り込む画面(autoFetch)では、検索条件(URL・body)の変化を少し待ってから検索する
  // (1文字ごとに API を呼ばない)。ボタンで検索する画面(autoFetch:false)は、押した時点の条件でそのまま検索する
  const debouncedBaseUrl = useDebouncedValue(baseUrl);
  const debouncedBodyKey = useDebouncedValue(latestBodyKey);
  const source: ListSource | null = autoFetch
    ? { url: debouncedBaseUrl, bodyKey: debouncedBodyKey }
    : manualSource;

  // SWR のキー(null の間は読まない)。ページ・件数・並び順の変化も新しいキーになる
  const requestKey =
    enabled && source
      ? listKey(method, source, paginationEnabled, page, limit, sortKeys)
      : null;
  const requestParams: ListRequest<TBody> | null = source
    ? {
        method,
        url: source.url,
        body: source.bodyKey ? (JSON.parse(source.bodyKey) as TBody | null) : null,
        paginationEnabled,
        page,
        limit,
        sortKeys,
      }
    : null;

  const presetOptions = cachePreset === "master" ? MASTER_SWR_OPTIONS : DOCUMENT_SWR_OPTIONS;
  // keepPreviousData: 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
  const { data, error, isValidating } = useSWR<T[] | ApiListResponse<T>>(
    requestKey,
    () => requestList<T, TBody>(requestParams as ListRequest<TBody>),
    { ...presetOptions, keepPreviousData: true },
  );

  // 読み込みの実行。今の条件の一覧は必ず読み直し、同じ一覧の他のページ・他の状態のキャッシュは捨てる
  // (次に開いた時に取り直す)。overrides は page/limit/sortKeys を一度に変える時に使う。
  const refetch = useCallback(
    async (overrides?: RefetchOverrides) => {
      if (!enabled) return;

      const nextPage = overrides?.page ?? page;
      const nextLimit = overrides?.limit ?? limit;
      const nextSortKeys = overrides?.sortKeys ?? sortKeys;
      const nextSource: ListSource = autoFetch
        ? { url: debouncedBaseUrl, bodyKey: debouncedBodyKey }
        : { url: baseUrl, bodyKey: latestBodyKey };
      const nextKey = listKey(
        method,
        nextSource,
        paginationEnabled,
        nextPage,
        nextLimit,
        nextSortKeys,
      );

      if (overrides?.page !== undefined) setPageState(overrides.page);
      if (overrides?.limit !== undefined) setLimitState(overrides.limit);
      if (overrides?.sortKeys !== undefined) setSortKeysState(overrides.sortKeys);
      if (!autoFetch) setManualSource(nextSource);

      const prefix = listKeyPrefix(method, nextSource.url);
      await mutate(
        (key) =>
          typeof key === "string" &&
          key.startsWith(prefix) &&
          key !== requestKey &&
          key !== nextKey,
        undefined,
        { revalidate: true },
      );
      // 今の条件のキーを読み直す(条件が変わる時は、次のキーの描画後に SWR が読み込む)
      await mutate(nextKey);
    },
    [
      enabled,
      page,
      limit,
      sortKeys,
      autoFetch,
      baseUrl,
      debouncedBaseUrl,
      debouncedBodyKey,
      latestBodyKey,
      method,
      paginationEnabled,
      requestKey,
      mutate,
    ],
  );

  // ページ送り（autoFetch:falseの画面でも、page stateの更新を待たず即座に正しいページで再取得できるようoverrideを使う）
  const changePage = useCallback(
    (nextPage: number) => {
      if (autoFetch) {
        setPageState(nextPage);
      } else {
        void refetch({ page: nextPage });
      }
    },
    [autoFetch, refetch],
  );

  // limitを変更したら1ページ目に戻す
  const changeLimit = useCallback(
    (nextLimit: number) => {
      if (autoFetch) {
        setLimitState(nextLimit);
        setPageState(1);
      } else {
        void refetch({ limit: nextLimit, page: 1 });
      }
    },
    [autoFetch, refetch],
  );

  // ヘッダクリックソート: 通常クリックは単一キーに置き換え、同じ列の再クリックで昇順⇔降順トグル。
  // 追加要望J-1-a(複合ソート): Shift+クリック(additive=true)の場合は既存のキー配列に追加・トグルし、
  // 他のキーは維持する(Excelの複数キーソートと同じ操作感)。キー数に上限は設けない。
  // ソート条件が変わったら1ページ目に戻す（limit変更時と同じ扱い）。
  // autoFetch:false の画面(audit-logs等、明示的な検索ボタン押下でのみ検索する画面)では、
  // state更新を待たず即座に新しいソート条件で再取得できるようoverrideを使う(changePage/changeLimitと同じ方針)
  const setSort = useCallback(
    (key: string, additive = false) => {
      let next: SortKey[];
      if (additive) {
        const index = sortKeys.findIndex((s) => s.key === key);
        if (index === -1) {
          next = [...sortKeys, { key, direction: "asc" }];
        } else {
          next = sortKeys.map((s, i) =>
            i === index
              ? { key, direction: s.direction === "asc" ? ("desc" as const) : ("asc" as const) }
              : s,
          );
        }
      } else {
        const isOnlyKey = sortKeys.length === 1 && sortKeys[0].key === key;
        next = isOnlyKey
          ? [
              {
                key,
                direction:
                  sortKeys[0].direction === "asc" ? ("desc" as const) : ("asc" as const),
              },
            ]
          : [{ key, direction: "asc" as const }];
      }

      if (autoFetch) {
        setSortKeysState(next);
        setPageState(1);
      } else {
        void refetch({ sortKeys: next, page: 1 });
      }
    },
    [autoFetch, refetch, sortKeys],
  );

  // 検索結果をクリアする（autoFetch:falseの画面で「条件リセット」時に結果も空にしたい場合に使う）。
  // キャッシュを空の一覧に置き換える(再読み込みはしない)。次に検索するまで空のまま。
  const reset = useCallback(() => {
    if (requestKey === null) return;
    void mutate(requestKey, [] as T[], { revalidate: false });
  }, [mutate, requestKey]);

  // 読み込み結果。読み込み前・無効の間は空の一覧・件数0。形の違う応答(空のオブジェクトなど)も空として描画する
  const items: T[] = Array.isArray(data) ? data : (data?.data ?? NO_ITEMS);
  const listTotal = Array.isArray(data) ? data.length : (data?.pagination?.total ?? 0);
  const listTotalPages = Array.isArray(data) || !data?.pagination ? 1 : data.pagination.totalPages;

  return {
    items,
    page,
    setPage: changePage,
    limit,
    setLimit: changeLimit,
    total: listTotal,
    totalPages: listTotalPages,
    loading: isValidating,
    error: error instanceof Error ? error.message : "",
    refetch,
    reset,
    // 後方互換: 先頭キー(プライマリキー)を単一ソートとして扱う既存の利用側(DataTable.tsxのsortBy/sortDirection)に
    // そのまま渡せるようにする。複数キーの見た目(▲②等)を出したい場合はsortKeysを使う
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
  };
}
