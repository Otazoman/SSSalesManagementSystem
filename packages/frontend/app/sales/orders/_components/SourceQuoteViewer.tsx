import React, { useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { useOnDemandData } from "../../../_shared/data/use-on-demand-data";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { issueReportPdf } from "../../../_shared/report-pdf/issue-report-pdf";

interface SourceQuoteAttachment {
  id?: string;
  fileName: string;
  storageType: "R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  attachmentR2Path?: string | null;
  fileType?: string;
  uploadedAt?: string;
}

interface SourceQuoteDetail {
  id: string;
  attachments?: SourceQuoteAttachment[];
}

interface SourceQuoteViewerProps {
  quoteId: string;
}

function findLatestPdfAttachment(
  attachments: SourceQuoteAttachment[] | undefined,
): SourceQuoteAttachment | null {
  const pdfAttachments = (attachments || []).filter(
    (att) =>
      att.storageType === "R2" &&
      att.attachmentR2Path &&
      att.fileType === "PDF",
  );
  if (pdfAttachments.length === 0) return null;
  return pdfAttachments.reduce((latest, current) =>
    (current.uploadedAt || "") > (latest.uploadedAt || "") ? current : latest,
  );
}

// Item7: 見積から作成した受注から、対象見積の見積書PDFをそのままプレビューできるようにするための
// 軽量な参照モーダル。編集・承認申請等の操作は一切持たず、既に生成済みのPDF添付を表示するのみ
// (未生成の場合のみ、見積画面と同じ「PDFを生成する」操作を明示的な確認の上で実行する)
export function SourceQuoteViewer({ quoteId }: SourceQuoteViewerProps) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState("");
  // 見積の取得。プレビューを開いた時に読む(閉じている間は読まない)
  const quote = useOnDemandData<SourceQuoteDetail>(open ? `/api/quotes/${quoteId}` : null, {
    defaultErrorMessage: "見積の取得に失敗しました",
  });
  const loading = quote.loading;
  const latestPdf = quote.data ? findLatestPdfAttachment(quote.data.attachments) : null;
  const pdfUrl = latestPdf ? `/api/quotes/download/${quoteId}/${latestPdf.id}` : null;
  const hasNoPdf = quote.data !== undefined && latestPdf === null;
  const loadError =
    quote.error !== undefined
      ? quote.error instanceof Error
        ? quote.error.message
        : "見積の取得に失敗しました"
      : "";
  const error = actionError || loadError;

  const handleOpen = () => {
    setOpen(true);
    setActionError("");
  };

  const handleGeneratePdf = async () => {
    if (!(await confirm(`対象見積 [ ${quoteId} ] の見積書PDFを生成しますか？`))) return;
    setActionError("");
    setGenerating(true);
    try {
      await issueReportPdf("/api/quotes", quoteId, { defaultErrorMessage: "PDF生成に失敗しました" });
      // 生成後に見積を読み直す(PDF の添付を表示するため)
      await quote.mutate();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "PDF生成に失敗しました");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleOpen()}
        className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 underline cursor-pointer"
      >
        📄 対象見積[{quoteId}]の見積書PDFをプレビュー
      </button>

      {open && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-4xl h-[90vh] p-4 space-y-3 flex flex-col">
            <div className="flex justify-between items-center border-b pb-2 shrink-0">
              <div>
                <h4 className="text-xs font-bold text-slate-700 uppercase font-mono">
                  {quoteId}
                </h4>
                <h3 className="text-sm font-black text-slate-800 mt-0.5">
                  対象見積の見積書PDFプレビュー(閲覧専用)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-slate-800 hover:text-slate-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {loading && (
              <p className="text-xs text-slate-700 text-center py-10">
                読み込み中...
              </p>
            )}

            {!loading && error && (
              <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg">
                ⚠️ {error}
              </div>
            )}

            {!loading && !error && hasNoPdf && (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center">
                <p className="text-xs text-slate-700">
                  この見積の見積書PDFはまだ生成されていません。
                </p>
                <Button
                  onClick={() => void handleGeneratePdf()}
                  disabled={generating}
                >
                  {generating ? "生成中..." : "📄 見積書PDFを生成する"}
                </Button>
              </div>
            )}

            {!loading && !error && pdfUrl && (
              <iframe
                src={pdfUrl}
                title={`見積書PDFプレビュー(${quoteId})`}
                className="flex-1 w-full border border-slate-200 rounded-lg"
              />
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100 shrink-0">
              <Button size="sm" onClick={() => setOpen(false)}>
                閉じる
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
