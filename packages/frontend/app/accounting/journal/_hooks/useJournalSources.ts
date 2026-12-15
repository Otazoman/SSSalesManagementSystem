"use client";

import { useCallback, useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useDebouncedValue } from "../../../_shared/hooks/use-debounced-value";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import type { JournalPair } from "../../_components/JournalPairTable";
import {
  JournalSourceCandidate,
  JournalSourceKind,
  JournalSourcePostResult,
} from "../_types";

export const JOURNAL_SOURCE_KIND_OPTIONS: {
  value: JournalSourceKind;
  label: string;
}[] = [
  { value: "purchase_order", label: "前払(発注)" },
  { value: "sales_order", label: "前受(受注)" },
  // REQ-030 手順3: 単体入金は仮受金で計上し、請求へ紐づけた時に売掛金へ振り替える(どちらも自動で作り、作れなかった時だけここから作る)
  { value: "cash_receipt", label: "仮受(単体入金)" },
  { value: "cash_receipt_link", label: "仮受の振替(単体入金の紐づけ)" },
  // REQ-030 手順3b: 単体支払(仮払金)と、支払へ紐づけた時の振替(買掛金 / 仮払金)
  { value: "cash_disbursement", label: "仮払(単体支払)" },
  { value: "cash_disbursement_link", label: "仮払の振替(単体支払の紐づけ)" },
  // REQ-030 手順4a: 入金の差額と返金(得意先へ)。どちらも自動で作り、作れなかった時だけここから作る
  { value: "payment_receipt_adjustment", label: "入金の差額" },
  { value: "refund_to_customer", label: "返金(得意先へ)" },
  // REQ-030 手順4b: 支払の差額と返金(仕入先から)
  { value: "payment_disbursement_adjustment", label: "支払の差額" },
  { value: "refund_from_supplier", label: "返金(仕入先から)" },
  { value: "sales_invoice", label: "売上" },
  { value: "purchase_recognition", label: "仕入" },
  { value: "payment_receipt", label: "入金(入金消込)" },
  { value: "payment_disbursement", label: "支払(支払消込)" },
];

export interface JournalSourceFilters {
  from: string;
  to: string;
  partnerId: string;
}

const EMPTY_FILTERS: JournalSourceFilters = { from: "", to: "", partnerId: "" };
const NO_ROWS: JournalSourceCandidate[] = [];
const NO_PARTNERS: { id: string; name: string }[] = [];

function fetchPartners(url: string): Promise<{ id: string; name: string }[]> {
  return swrFetcher(url) as Promise<{ id: string; name: string }[]>;
}

// 仕訳の確認(作成前のプレビュー)の状態
export interface JournalPreviewState {
  loading: boolean;
  error?: string;
  pairs?: JournalPair[];
}

/**
 * 伝票を選んで仕訳を作る(V-4)。種別を選んで未転記の伝票を一覧し、複数を選んで1件ずつ仕訳にする
 * (1リクエスト=1件。無料プランのD1のクエリ数に収めるため、フロントが順に呼ぶ)。
 */
export function useJournalSources(enabled: boolean, onPosted?: () => void) {
  const [kind, setKind] = useState<JournalSourceKind>("sales_invoice");
  const [filters, setFilters] = useState<JournalSourceFilters>(EMPTY_FILTERS);
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<JournalSourcePostResult[]>([]);
  // 伝票ID→仕訳の確認(開いている行だけ持つ)
  const [previews, setPreviews] = useState<Record<string, JournalPreviewState>>({});

  // 取引先マスタ(MASTER の preset・5分)。取得に失敗した時は空の一覧にする
  const { data: partnerData } = useSWR<{ id: string; name: string }[]>(
    enabled ? "/api/partners?status=active" : null,
    fetchPartners,
    MASTER_SWR_OPTIONS,
  );
  const partners = partnerData ?? NO_PARTNERS;

  // BUG-031: 他の一覧と同じく、条件を入力するとすぐ絞り込む(入力のたびに検索しないよう、少し待つ)
  const debouncedFilters = useDebouncedValue(filters);
  // 仕訳にする伝票の選択。種別・検索条件が変わったら解除する(全件表示で、ページ送りは無い)
  const selection = useListSelection<JournalSourceCandidate>({
    getId: (r) => r.sourceRefId,
    resetKey: JSON.stringify({ kind, filters: debouncedFilters }),
  });
  const selected = useMemo(() => new Set(selection.selectedIds), [selection.selectedIds]);
  // 仕訳にしていない伝票の一覧(SWR)。キーは種別・検索条件の URL。種別・条件を変えると新しいキーを読む
  const listParams = new URLSearchParams({ kind });
  if (debouncedFilters.from) listParams.set("startDate", debouncedFilters.from);
  if (debouncedFilters.to) listParams.set("endDate", debouncedFilters.to);
  if (debouncedFilters.partnerId) listParams.set("partnerId", debouncedFilters.partnerId);
  const listKey = enabled ? `/api/journal-sources?${listParams.toString()}` : null;
  const { mutate: mutateList } = useSWRConfig();
  const { data: listData, error: listError, isValidating: loading } = useSWR<JournalSourceCandidate[]>(
    listKey,
    (url: string) =>
      apiFetch<JournalSourceCandidate[]>(url, {
        defaultErrorMessage: "仕訳にしていない伝票の取得に失敗しました",
      }),
    {
      ...DOCUMENT_SWR_OPTIONS,
      // 条件が変わった時も、新しい結果が来るまで前の一覧を表示する(以前の useState 版と同じ)
      keepPreviousData: true,
      // 一覧が届いたら、仕訳の確認(開いている行)を空にする(選択は resetKey・作成後の clear で解除する)
      onSuccess: () => {
        setPreviews({});
        setError("");
      },
      onError: (err) =>
        setError(
          err instanceof Error ? err.message : "仕訳にしていない伝票の取得に失敗しました",
        ),
    },
  );
  // 取得に失敗した時は一覧を空にする(以前の load と同じ)
  const rows = listError ? NO_ROWS : (listData ?? NO_ROWS);

  // 一覧の読み直し(今の条件のキーを読み直す)
  const load = useCallback(async () => {
    if (listKey === null) return;
    await mutateList(listKey, undefined, { revalidate: true });
  }, [listKey, mutateList]);

  const changeKind = useCallback((next: JournalSourceKind) => {
    setKind(next);
    setResults([]);
  }, []);

  const toggle = useCallback((row: JournalSourceCandidate) => selection.toggle(row), [selection]);

  // 全件表示の一覧の全選択・全解除(ページ送りは無いので、このページ=一覧全件)
  const togglePage = useCallback(() => selection.togglePage(rows), [selection, rows]);
  const allSelected = selection.isPageAllSelected(rows);
  const indeterminate = selection.isPageIndeterminate(rows);

  // 仕訳を作る前に、借方・貸方の組を確認する(保存はしない)。開いている行をもう一度押すと閉じる
  const togglePreview = useCallback(
    async (sourceRefId: string) => {
      if (previews[sourceRefId]) {
        setPreviews((prev) => {
          const next = { ...prev };
          delete next[sourceRefId];
          return next;
        });
        return;
      }
      setPreviews((prev) => ({ ...prev, [sourceRefId]: { loading: true } }));
      try {
        const data = await apiFetch<{ pairs: JournalPair[] }>("/api/journal-sources/preview", {
          method: "POST",
          json: { kind, sourceRefId },
          defaultErrorMessage: "仕訳の内容を確認できませんでした",
        });
        setPreviews((prev) => ({ ...prev, [sourceRefId]: { loading: false, pairs: data.pairs } }));
      } catch (err) {
        setPreviews((prev) => ({
          ...prev,
          [sourceRefId]: {
            loading: false,
            error: err instanceof Error ? err.message : "仕訳の内容を確認できませんでした",
          },
        }));
      }
    },
    [previews, kind],
  );

  const selectedRows = selection.selectedRows;
  const selectedTotal = useMemo(
    () => selectedRows.reduce((sum, r) => sum + r.amount, 0),
    [selectedRows],
  );

  // 選んだ伝票を1件ずつ仕訳にする。失敗した伝票があっても、残りは続けて処理する
  const createSelected = useCallback(async () => {
    const targets = selection.selectedRows;
    if (targets.length === 0) return;
    setPosting(true);
    setError("");
    setResults([]);
    setProgress({ done: 0, total: targets.length });
    const collected: JournalSourcePostResult[] = [];
    for (const target of targets) {
      try {
        const result = await apiFetch<{ success: boolean; message: string }>(
          "/api/journal-sources/post",
          {
            method: "POST",
            json: { kind, sourceRefId: target.sourceRefId },
            defaultErrorMessage: "仕訳の作成に失敗しました",
          },
        );
        collected.push({
          sourceRefId: target.sourceRefId,
          ok: result.success,
          message: result.message,
        });
      } catch (err) {
        collected.push({
          sourceRefId: target.sourceRefId,
          ok: false,
          message:
            err instanceof Error ? err.message : "仕訳の作成に失敗しました",
        });
      }
      setProgress({ done: collected.length, total: targets.length });
    }
    setResults(collected);
    setPosting(false);
    // 作成後は選択を外す(以前は一覧の再読み込みで空になっていた)
    selection.clear();
    await load();
    onPosted?.();
  }, [selection, kind, load, onPosted]);

  return {
    kind,
    changeKind,
    filters,
    setFilters,
    clearFilters: () => setFilters(EMPTY_FILTERS),
    partners,
    rows,
    loading,
    error,
    selected,
    selectedCount: selection.count,
    clearSelection: selection.clear,
    toggle,
    togglePage,
    allSelected,
    indeterminate,
    selectedRows,
    selectedTotal,
    previews,
    togglePreview,
    posting,
    progress,
    results,
    load,
    createSelected,
  };
}
