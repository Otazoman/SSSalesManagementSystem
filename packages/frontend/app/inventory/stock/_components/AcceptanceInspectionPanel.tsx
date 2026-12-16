"use client";

import { useState } from "react";
import { SourceDocumentLink } from "./SourceDocumentLink";
import { Button } from "../../../_shared/ui/Button";
import { PageSelectCheckbox, SelectionBar } from "../../../_shared/ui/SelectionBar";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import { bulkSelectLimitError } from "../../../_shared/hooks/bulk-select-guard";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useLoadCompanySettings } from "../../../_shared/data/use-company-settings-data";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../../_shared/ui/MasterLoadErrorNotice";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { Pagination } from "../../../_shared/ui/Pagination";
import { DataTable, DataTableColumn } from "../../../_shared/ui/DataTable";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import { getApprovalResultStatus } from "../../../_shared/status/approval-result-status";
import { useInventoryHistory } from "../_hooks/useInventoryHistory";
import { ReceiptHeaderRecord } from "../_types";
import {
  AcceptanceInspectionMailModal,
  AcceptanceInspectionContactOption,
} from "./AcceptanceInspectionMailModal";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { issueReportPdf, sendWithIssuedPdf, bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import { usePartnerNames } from "../../../_shared/hooks/use-master-names";

// 送信先メールアドレスの形式(_shared/ui/MailSendModal.tsx の判定と同じ。共通の定義は無いため複製している)
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+$/;

const STATUS_OPTIONS = [
  { value: "", label: "🌐 すべて" },
  { value: "UNAPPROVED", label: "🟡 承認申請中" },
  { value: "APPROVED", label: "🟢 承認済み" },
  { value: "REMANDED", label: "🔴 差戻し" },
  { value: "CANCELED", label: "🔵 取下げ" },
];

const inputClass =
  "w-full text-sm border border-slate-300 rounded px-2 py-2 bg-white text-slate-900";

const COLUMNS: DataTableColumn[] = [
  { key: "select", label: "", align: "center" },
  { key: "id", label: "入庫伝票番号", sortable: true },
  { key: "receivedDate", label: "入荷日", sortable: true },
  { key: "partnerId", label: "仕入先", sortable: true },
  // REQ-021: 元の発注
  { key: "orderId", label: "発注番号" },
  { key: "status", label: "ステータス", sortable: true },
  { key: "actions", label: "検収書・メール", align: "right" },
];

/**
 * 検収書発行(Item9、発注書と同じ方式=オンデマンド発行+複数バージョン管理の添付テーブル):
 * 承認済みの入庫からPDFを都度発行し、選択して送信(個別/一括、方式A)できるようにする専用タブ。
 * 納品書発行タブ(DeliveryNotePanel.tsx)と同じ骨格だが、単一R2パス列ではなく複数バージョン
 * 管理のため「発行」操作と「最新版をダウンロード」操作を分離している。
 */
export function AcceptanceInspectionPanel() {
  const confirm = useConfirm();
  // TSK-020: PDF の発行・送信・一括送信は更新の権限で確かめる(サーバーの /:id/pdf・send-email と同じ)
  const { canUpdate } = usePagePermissions();
  const history = useInventoryHistory(true, "receipt");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // 一括メール送信の選択(ページをまたいで保持)。検索条件が変わったら解除する。検収書の一覧(承認済みのみ選択可)
  const selection = useListSelection<ReceiptHeaderRecord>({
    getId: (h) => h.id,
    resetKey: JSON.stringify({
      historyType: history.historyType,
      status: history.status,
      dateFrom: history.dateFrom,
      dateTo: history.dateTo,
      createdBy: history.createdBy,
      warehouseId: history.warehouseId,
      locationId: history.locationId,
      partnerId: history.partnerId,
    }),
    isSelectable: (h) => h.status === "APPROVED",
  });
  const selectedIds = selection.selectedIds;
  // PERF-12: 条件に合う全件を選択(適用中の絞り込み。上限超過は 400 の案内をそのまま表示する)
  const selectAllMatching = useSelectAllMatching<ReceiptHeaderRecord>({
    selectAllPath: "/api/stock-receipts/select-all",
    listUrl: history.listUrl,
    addRows: selection.addRows,
  });
  const [isMailSending, setIsMailSending] = useState(false);
  const [mailModalTarget, setMailModalTarget] =
    useState<ReceiptHeaderRecord | null>(null);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [selectedContactId, setSelectedContactId] = useState("");
  // BUG-130: 会社設定で宛先を登録済み連絡先に限定しているか(ほかの帳票のメール送信と同じ)
  const [restrictToRegisteredContacts, setRestrictToRegisteredContacts] = useState(false);
  const [partnerContacts, setPartnerContacts] = useState<
    AcceptanceInspectionContactOption[]
  >([]);
  // 送信先の担当者マスタの読み込みに失敗したか(モーダルの中の通知と「再読み込み」に使う)
  const [contactsFailed, setContactsFailed] = useState(false);
  const loadMailContacts = async (header: ReceiptHeaderRecord) => {
    setContactsFailed(false);
    try {
      const data = await apiFetch<
        | AcceptanceInspectionContactOption[]
        | { data: AcceptanceInspectionContactOption[] }
      >(`/api/partner-contacts?customerId=${header.partnerId}`);
      setPartnerContacts(Array.isArray(data) ? data : data.data || []);
    } catch (err) {
      console.error("取引先担当者マスタの取得に失敗しました", err);
      setContactsFailed(true);
    }
  };
  const mailContactFailures = useMasterLoadErrors([
    {
      label: "取引先担当者マスタ",
      error: contactsFailed ? true : undefined,
      retry: () => (mailModalTarget ? loadMailContacts(mailModalTarget) : undefined),
    },
  ]);

  // lockedType="receipt"相当の使い方のため、headers は常に ReceiptHeaderRecord[] で渡ってくる
  const receiptHeaders = history.headers as unknown as ReceiptHeaderRecord[];
  // 取引先の名前は、一覧に出している伝票の取引先の id だけ読む(PERF-13)
  const partnerName = usePartnerNames(receiptHeaders.map((h) => h.partnerId));

  const toggleSelect = (row: ReceiptHeaderRecord) => {
    selection.toggle(row);
  };

  const handleGeneratePdf = async (h: ReceiptHeaderRecord) => {
    setGeneratingId(h.id);
    setError("");
    setMessage("");
    try {
      const result = await issueReportPdf<{ message?: string }>("/api/stock-receipts", h.id, { defaultErrorMessage: "検収書PDFの生成に失敗しました" });
      setMessage(result.message || "検収書PDFを生成しました");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "検収書PDFの生成に失敗しました",
      );
    } finally {
      setGeneratingId(null);
    }
  };

  const handleDownloadLatest = async (h: ReceiptHeaderRecord) => {
    setDownloadingId(h.id);
    setError("");
    try {
      const detail = await apiFetch<{
        attachments: Array<{
          id: string;
          fileType: string;
          uploadedAt: string;
        }>;
      }>(`/api/stock-receipts/${h.id}`, {
        defaultErrorMessage: "検収書の取得に失敗しました",
      });
      const latest = detail.attachments
        .filter((att) => att.fileType === "PDF")
        .sort(
          (a, b) =>
            new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
        )[0];
      if (!latest) {
        setError(
          "この入庫にはまだ検収書PDFが発行されていません。先に「発行」を押してください。",
        );
        return;
      }
      window.open(
        `/api/stock-receipts/download/${h.id}/${latest.id}`,
        "_blank",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "検収書の取得に失敗しました",
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const loadCompanySettings = useLoadCompanySettings();
  const handleOpenMailModal = async (header: ReceiptHeaderRecord) => {
    loadCompanySettings()
      .then((data) => setRestrictToRegisteredContacts(data?.is_otp_download_restricted_to_contacts === true))
      .catch(() => setRestrictToRegisteredContacts(false));
    setError("");
    setRecipientEmail("");
    setSelectedContactId("");
    setPartnerContacts([]);
    setMailModalTarget(header);
    if (!header.partnerId) return;
    await loadMailContacts(header);
  };

  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact?.email) setRecipientEmail(contact.email);
  };

  const handleSingleSend = async () => {
    if (!mailModalTarget) return;
    // MailSendModal.tsx と同じ判定(空白を含まず @ の前後に文字がある形)
    if (!EMAIL_FORMAT.test(recipientEmail.trim())) {
      setError("有効な送信先メールアドレスを入力してください");
      return;
    }
    if (
      !(await confirm(
        `検収書 [ ${mailModalTarget.id} ] を以下の宛先へ送信しますか？\n送信先: ${recipientEmail}`,
      ))
    )
      return;

    setIsMailSending(true);
    setError("");
    try {
      const result = await sendWithIssuedPdf("/api/stock-receipts", mailModalTarget.id, () =>
        apiFetch<{ message?: string }>(
        `/api/stock-receipts/${mailModalTarget.id}/send-email`,
        {
          method: "POST",
          json: { recipientEmail },
          defaultErrorMessage: "メール送信に失敗しました",
        },
      ),
      );
      setMessage(result.message || "メールの送信を予約しました");
      setMailModalTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "メール送信に失敗しました");
    } finally {
      setIsMailSending(false);
    }
  };

  const handleBulkSend = async () => {
    if (selection.count === 0) return;
    const limitError = bulkSelectLimitError(selection.count);
    if (limitError) {
      setError(limitError);
      return;
    }
    if (
      !(await confirm(
        `選択した ${selectedIds.length} 件の検収書をメール一括送信しますか？`,
      ))
    )
      return;

    setIsMailSending(true);
    setError("");
    try {
      const result = await bulkSendWithIssuedPdf("/api/stock-receipts", selectedIds, (targetIds) =>
        apiFetch<{ message?: string }>(
        "/api/stock-receipts/bulk-send-email",
        {
          method: "POST",
          json: { receiptIds: targetIds },
          defaultErrorMessage: "メール一括送信に失敗しました",
        },
      ),
      );
      setMessage(result.message || "メールの一括送信を予約しました");
      selection.clear();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "メール一括送信に失敗しました",
      );
    } finally {
      setIsMailSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <MessageBanner message={message} error={error || history.detailError} />
      <MasterLoadErrorNotice failures={history.masterLoadFailures} />

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              入荷日(From)
            </label>
            <input
              type="date"
              value={history.dateFrom}
              onChange={(e) => history.setDateFrom(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              入荷日(To)
            </label>
            <input
              type="date"
              value={history.dateTo}
              onChange={(e) => history.setDateTo(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">仕入先</label>
            {/* 取引先は候補検索で選ぶ(PERF-13) */}
            <PartnerSearchSelect
              ariaLabel="仕入先"
              value={history.partnerId}
              onChange={(row) => history.setPartnerId(row?.id ?? "")}
              // 履歴の絞り込みは、古い伝票も探せるよう全種別・全状態を候補にする
              types="all"
              statuses={["active", "temporary", "suspended"]}
              placeholder="🌐 すべて(コード・名前で検索)"
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              ステータス
            </label>
            <select
              value={history.status}
              onChange={(e) => history.setStatus(e.target.value)}
              className={inputClass}
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={history.clearFilters}
              className="text-sm border border-slate-300 px-3 py-2 rounded font-bold text-slate-800 bg-white hover:bg-slate-50 transition-colors shadow-sm cursor-pointer w-full"
            >
              条件クリア
            </button>
          </div>
        </div>
        <div className="flex justify-end items-center gap-3">
          <span className="text-xs font-bold text-slate-700 bg-slate-200/60 px-2.5 py-1 rounded-full">
            該当件数:{" "}
            <span className="font-black text-indigo-600">{history.total}</span>{" "}
            件
          </span>
          <SelectionBar
            count={selectedIds.length}
            onClear={selection.clear}
            selectAll={
              receiptHeaders.length > 0
                ? {
                    onSelectAll: () => void selectAllMatching.selectAllMatching(),
                    loading: selectAllMatching.loading,
                    disabled: !selectAllMatching.available,
                    notice: selectAllMatching.notice,
                  }
                : undefined
            }
          />
          <Button
            size="sm"
            onClick={() => void handleBulkSend()}
            disabled={selectedIds.length === 0 || isMailSending || !canUpdate}
          >
            {isMailSending
              ? "送信中..."
              : `選択したデータをメール一括送信 (${selectedIds.length}件) 📧`}
          </Button>
        </div>
      </div>

      <DataTable
        columns={COLUMNS.map((c) =>
          c.key === "select"
            ? {
                ...c,
                label: (
                  <PageSelectCheckbox
                    checked={selection.isPageAllSelected(receiptHeaders)}
                    indeterminate={selection.isPageIndeterminate(receiptHeaders)}
                    disabled={!canUpdate}
                    onChange={() => selection.togglePage(receiptHeaders)}
                  />
                ),
              }
            : c,
        )}
        data={receiptHeaders}
        loading={history.loading}
        emptyMessage="該当するデータはありません"
        sortBy={history.sortBy}
        sortDirection={history.sortDirection}
        sortKeys={history.sortKeys}
        onSortChange={history.setSort}
        renderRow={(h) => {
          const canIssue = h.status === "APPROVED";
          return (
            <tr
              key={h.id}
              className="border-b border-slate-100 hover:bg-slate-50"
            >
              <td className="px-4 py-3 text-center">
                <input
                  type="checkbox"
                  disabled={!canIssue || !canUpdate}
                  checked={selectedIds.includes(h.id)}
                  onChange={() => toggleSelect(h)}
                  className="disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                />
              </td>
              <td className="px-4 py-3 font-mono text-slate-700">{h.id}</td>
              <td className="px-4 py-3">{h.receivedDate?.slice(0, 10)}</td>
              <td className="px-4 py-3">{partnerName(h.partnerId) || "-"}</td>
              <td className="px-4 py-3 whitespace-nowrap">
                {h.orderId ? <SourceDocumentLink kind="purchase_order" id={h.orderId} /> : <span className="text-slate-500">-</span>}
              </td>
              <td className="px-4 py-3">
                <StatusBadge {...getApprovalResultStatus(h.status)} />
              </td>
              <td className="px-4 py-3 text-right">
                {!canIssue ? (
                  <span className="text-slate-500">-</span>
                ) : (
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={generatingId === h.id || !canUpdate}
                      onClick={() => void handleGeneratePdf(h)}
                      className="text-xs bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded font-bold cursor-pointer disabled:opacity-50"
                    >
                      {generatingId === h.id ? "発行中..." : "📄 検収書発行"}
                    </button>
                    <button
                      type="button"
                      disabled={downloadingId === h.id}
                      onClick={() => void handleDownloadLatest(h)}
                      className="text-xs bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded font-bold cursor-pointer disabled:opacity-50"
                    >
                      📥 最新版
                    </button>
                    <Button
                      size="sm"
                      disabled={!canUpdate}
                      onClick={() => void handleOpenMailModal(h)}
                    >
                      ✉️ 送信
                    </Button>
                  </div>
                )}
              </td>
            </tr>
          );
        }}
      />

      <Pagination
        page={history.page}
        totalPages={history.totalPages}
        total={history.total}
        limit={history.limit}
        onPageChange={history.setPage}
        onLimitChange={history.setLimit}
      />

      {mailModalTarget && (
        <AcceptanceInspectionMailModal
          receiptId={mailModalTarget.id}
          masterLoadFailures={mailContactFailures}
          recipientEmail={recipientEmail}
          setRecipientEmail={setRecipientEmail}
          partnerContacts={partnerContacts}
          selectedContactId={selectedContactId}
          onContactSelect={handleContactSelect}
          onClose={() => setMailModalTarget(null)}
          onSend={() => void handleSingleSend()}
          isMailSending={isMailSending}
          restrictToRegisteredContacts={restrictToRegisteredContacts}
          error={error}
        />
      )}
    </div>
  );
}
