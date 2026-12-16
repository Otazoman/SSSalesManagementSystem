import type { Dispatch, SetStateAction } from "react";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { todayJst } from "shared/date/jst-date";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import type { usePurchaseRequisitionList } from "./usePurchaseRequisitionList";

// 購買申請のCSV出力・取り込み(CSV出力は一覧の適用中の条件で絞る。取り込み後に一覧を再取得する)
export function usePurchaseRequisitionCsv({
  confirm,
  list,
  setMessage,
  setError,
  setIsSubmitting,
}: {
  confirm: ConfirmFn;
  list: ReturnType<typeof usePurchaseRequisitionList>;
  setMessage: Dispatch<SetStateAction<string>>;
  setError: Dispatch<SetStateAction<string>>;
  setIsSubmitting: Dispatch<SetStateAction<boolean>>;
}) {
  const { syncRequisitions, filterStatus } = list;

  const handleDownloadCsv = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      // PERF-14: 適用中の検索条件で絞った URL(usePurchaseRequisitionList の csvUrl)
      const res = await fetch(list.csvUrl, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        // PERF-14: サーバーの案内文(件数超過など)をそのまま表示する
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "サーバー側でのCSV生成に失敗しました");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        `purchase_requisitions_export_${todayJst()}.csv`,
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMessage("📊 CSVファイルのダウンロードが完了しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSVのダウンロード中にエラーが発生しました");
    }
  };

  const handleImportCsv = async (file: File) => {
    // BUG-061: ほかの伝票(見積・受注・売上・請求・仕入・支払)と同じく、取り込む前に上書きの確認を出す
    if (
      !(await confirm(
        `選択したCSVファイル [ ${file.name} ] を読み込んで、購買申請データをCSVインポート(登録・同期)しますか？\n※既存の同一コードデータは明細含め上書きされます。`,
      ))
    ) {
      return false;
    }
    setIsSubmitting(true);
    setError("");
    setMessage("");
    const formData = new FormData();
    formData.append("file", file);
    try {
      const data = await apiFetch<{ message?: string }>("/api/purchase-requisitions/bulk-register", {
        method: "POST",
        body: formData,
        defaultErrorMessage: "インポートに失敗しました",
      });
      setMessage(data.message || "CSVインポートが完了しました");
      void syncRequisitions(filterStatus);
      return true;
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  };

  return { handleDownloadCsv, handleImportCsv };
}
