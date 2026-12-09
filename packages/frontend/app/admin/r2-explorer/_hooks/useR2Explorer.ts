"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { DOCUMENT_SWR_OPTIONS, MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { R2BucketOption, R2ListResult, R2ExplorerItem } from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

const BUCKETS_KEY = "/api/r2-explorer/buckets";

// Item13-a: R2参照機能。既存のR2ExplorerModal(admin/mail-settings、フォント/ロゴ選択用の
// system/quotesバケット限定ピッカー)とは別に、全バケットを横断してブラウズ・削除・リネームできる
// 独立画面用のhook。ナビゲーション(フォルダを開く/上へ戻る)の考え方はR2ExplorerModalを踏襲する
// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useR2Explorer() {
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  // 選んだバケット(未選択なら一覧の先頭のバケット)。一覧の読み込み後に先頭を選ぶ処理は、表示の時に決める
  const [selectedBucket, setSelectedBucket] = useState("");
  const [prefix, setPrefix] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const bucketsRes = useSWR(BUCKETS_KEY, fetchJson<R2BucketOption[]>, {
    ...MASTER_SWR_OPTIONS,
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "バケット一覧の取得に失敗しました"),
  });
  const buckets = bucketsRes.data ?? [];
  const bucket = selectedBucket || (buckets[0]?.key ?? "");

  // 一覧は、バケットかprefixが変わった時に読む(失敗した時は結果を空にする)
  const objectsKey = bucket
    ? `/api/r2-explorer/objects?${new URLSearchParams({ bucket, prefix }).toString()}`
    : null;
  const objectsRes = useSWR(objectsKey, fetchJson<R2ListResult>, {
    ...DOCUMENT_SWR_OPTIONS,
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "ファイル一覧の取得に失敗しました"),
  });
  const result = objectsRes.error ? null : (objectsRes.data ?? null);
  const loading = objectsRes.isValidating;

  // 今の一覧を読み直す(削除・リネーム・アップロードの後)
  const refreshObjects = async () => {
    if (objectsKey) await mutate(objectsKey);
  };

  // 移動したら、前の画面のエラーは消す(従来の読み込みの開始時と同じ)
  const handleSelectBucket = (key: string) => {
    setError("");
    setSelectedBucket(key);
    setPrefix("");
  };

  const handleOpenFolder = (item: R2ExplorerItem) => {
    if (item.type !== "folder") return;
    setError("");
    setPrefix(item.path);
  };

  const handleNavigateUp = () => {
    if (result?.parentPrefix != null) {
      setError("");
      setPrefix(result.parentPrefix);
    }
  };

  const handleDelete = async (item: R2ExplorerItem) => {
    if (item.type !== "file") return false;
    if (!(await confirm(`ファイル [ ${item.name} ] を削除しますか？\nこの操作は取り消せません。`))) return false;

    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>("/api/r2-explorer/objects/delete", {
        method: "POST",
        json: { bucket, key: item.path },
        defaultErrorMessage: "ファイルの削除に失敗しました",
      });
      setMessage(data.message || "ファイルを削除しました");
      await refreshObjects();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  const handleRename = async (item: R2ExplorerItem, newName: string) => {
    if (item.type !== "file") return false;
    const trimmed = newName.trim();
    if (!trimmed || trimmed === item.name) return false;

    const newKey = item.path.slice(0, item.path.length - item.name.length) + trimmed;

    setError("");
    setMessage("");
    try {
      const data = await apiFetch<{ message?: string }>("/api/r2-explorer/objects/rename", {
        method: "POST",
        json: { bucket, oldKey: item.path, newKey },
        defaultErrorMessage: "ファイル名の変更に失敗しました",
      });
      setMessage(data.message || "ファイル名を変更しました");
      await refreshObjects();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  // 追加要望L-3-d: ダウンロード(認証付きfetch→Blob→保存)。日本語ファイル名はitem.nameをそのまま使う
  const handleDownload = async (item: R2ExplorerItem) => {
    if (item.type !== "file") return;
    setError("");
    setMessage("");
    try {
      const params = new URLSearchParams({ bucket, key: item.path });
      const res = await fetch(`/api/r2-explorer/objects/download?${params.toString()}`, { credentials: "include" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { message?: string }).message || "ダウンロードに失敗しました");
      }
      const blob = await res.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(objectUrl);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };

  // 追加要望L-3-d: アップロード。同名ファイルがある場合は確認のうえ、上書き指定で再送する
  const handleUpload = async (file: File) => {
    setError("");
    setMessage("");
    const send = async (overwrite: boolean) => {
      const form = new FormData();
      form.set("bucket", bucket);
      form.set("prefix", prefix);
      form.set("file", file);
      if (overwrite) form.set("overwrite", "true");
      return apiFetch<{ message?: string }>("/api/r2-explorer/objects/upload", {
        method: "POST",
        body: form,
        defaultErrorMessage: "アップロードに失敗しました",
      });
    };
    try {
      let data;
      try {
        data = await send(false);
      } catch (err) {
        if (err instanceof Error && err.message.includes("同名のファイルが既に存在")) {
          if (!(await confirm(`同名のファイル [ ${file.name} ] が既に存在します。上書きしますか？\nこの操作は取り消せません。`))) return false;
          data = await send(true);
        } else {
          throw err;
        }
      }
      setMessage(data.message || "アップロードしました");
      await refreshObjects();
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    }
  };

  return {
    buckets,
    bucket,
    prefix,
    result,
    loading,
    message,
    setMessage,
    error,
    setError,
    handleSelectBucket,
    handleOpenFolder,
    handleNavigateUp,
    handleDelete,
    handleRename,
    handleDownload,
    handleUpload,
  };
}
