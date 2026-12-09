"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import {
  JournalExportFormat,
  JournalExportColumnKey,
  JournalExportLayout,
  LINE_LAYOUT_COLUMN_KEYS,
  PAIR_LAYOUT_COLUMN_KEYS,
} from "../_types";

const FORMAT_KEY = "/api/journal-export-format";

// 編集画面: 開くたびに最新を読む(キャッシュを表示に使わず、読み直しの応答で初期化する)。
// 保存時は画面の設定全体を PUT するため、古い値で上書きしないようにする(swr-presets.ts の注意を参照)。
const FRESH_OPTIONS = {
  dedupingInterval: 0,
  revalidateOnMount: true,
};

// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useJournalExportFormat(enabled: boolean) {
  const [format, setFormat] = useState<JournalExportFormat | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { mutate } = useSWRConfig();

  // 読み込み中の表示は isValidating で判定する(読み込みの応答で画面の編集状態を初期化するため、data は使わない)
  const { isValidating, mutate: reloadFormat } = useSWR(enabled ? FORMAT_KEY : null, fetchJson<JournalExportFormat>, {
    ...FRESH_OPTIONS,
    onSuccess: (data) => setFormat(data),
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "設定の取得に失敗しました"),
  });
  const loading = !enabled || isValidating;

  const load = async () => {
    await reloadFormat();
  };

  const moveColumn = (index: number, direction: -1 | 1) => {
    setFormat((prev) => {
      if (!prev) return prev;
      const target = index + direction;
      if (target < 0 || target >= prev.columns.length) return prev;
      const columns = [...prev.columns];
      [columns[index], columns[target]] = [columns[target], columns[index]];
      return { ...prev, columns };
    });
  };

  const toggleColumn = (key: JournalExportColumnKey, enabledValue: boolean) => {
    setFormat((prev) =>
      prev
        ? { ...prev, columns: prev.columns.map((c) => (c.key === key ? { ...c, enabled: enabledValue } : c)) }
        : prev,
    );
  };

  const relabelColumn = (key: JournalExportColumnKey, label: string) => {
    setFormat((prev) =>
      prev ? { ...prev, columns: prev.columns.map((c) => (c.key === key ? { ...c, label } : c)) } : prev,
    );
  };

  const setDelimiter = (delimiter: JournalExportFormat["delimiter"]) => {
    setFormat((prev) => (prev ? { ...prev, delimiter } : prev));
  };

  const setDateFormat = (dateFormat: JournalExportFormat["dateFormat"]) => {
    setFormat((prev) => (prev ? { ...prev, dateFormat } : prev));
  };

  // 1行の単位を切り替え、その形式で使う列を出力し、使わない列を出力しないようにまとめて切り替える
  // (切り替えたあとで、列ごとに出力する・しないを変えられる)
  const setLayout = (layout: JournalExportLayout) => {
    const [on, off] =
      layout === "PAIR"
        ? [PAIR_LAYOUT_COLUMN_KEYS, LINE_LAYOUT_COLUMN_KEYS]
        : [LINE_LAYOUT_COLUMN_KEYS, PAIR_LAYOUT_COLUMN_KEYS];
    setFormat((prev) =>
      prev
        ? {
            ...prev,
            layout,
            columns: prev.columns.map((c) =>
              on.includes(c.key) ? { ...c, enabled: true } : off.includes(c.key) ? { ...c, enabled: false } : c,
            ),
          }
        : prev,
    );
  };

  const setIncludeHeaderRow = (includeHeaderRow: boolean) => {
    setFormat((prev) => (prev ? { ...prev, includeHeaderRow } : prev));
  };

  const save = async () => {
    if (!format) return;
    setSaving(true);
    setMessage("");
    setError("");
    try {
      await apiFetch(FORMAT_KEY, { method: "PUT", json: format });
      setMessage("保存しました");
      // 保存した内容をキャッシュへ入れる(画面の編集内容はそのまま。保存のあとに読み直す通信はしない)
      void mutate(FORMAT_KEY, format, { revalidate: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  return {
    format,
    loading,
    saving,
    message,
    error,
    moveColumn,
    toggleColumn,
    relabelColumn,
    setDelimiter,
    setDateFormat,
    setIncludeHeaderRow,
    setLayout,
    save,
    reload: load,
  };
}
