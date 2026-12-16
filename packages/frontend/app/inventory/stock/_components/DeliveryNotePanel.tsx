"use client";

import { useState } from "react";
import { SourceDocumentLink } from "./SourceDocumentLink";
import { Button } from "../../../_shared/ui/Button";
import { PageSelectCheckbox, SelectionBar } from "../../../_shared/ui/SelectionBar";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import { bulkSelectLimitError } from "../../../_shared/hooks/bulk-select-guard";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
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
import { ShipmentHeaderRecord } from "../_types";
import {
  DeliveryNoteMailModal,
  DeliveryNoteContactOption,
} from "./DeliveryNoteMailModal";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { issueReportPdf, sendWithIssuedPdf, bulkSendWithIssuedPdf } from "../../../_shared/report-pdf/issue-report-pdf";
import { PartnerSearchSelect } from "../../../_shared/ui/PartnerSearchSelect";
import { usePartnerNames } from "../../../_shared/hooks/use-master-names";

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
  { key: "id", label: "出庫伝票番号", sortable: true },
  { key: "shippedDate", label: "出荷日", sortable: true },
  { key: "partnerId", label: "得意先", sortable: true },
  // REQ-022: 元の受注
  { key: "salesOrderId", label: "受注番号" },
  { key: "status", label: "ステータス", sortable: true },
  { key: "actions", label: "帳票・メール", align: "right" },
];

/**
 * 画面構成再編: 出庫確定時に自動生成される納品書PDF・納品予定データCSVを一覧から
 * 参照・ダウンロードするための専用タブ。既存のInventoryHistoryPanel内の同等ボタンは
 * 変更せず残したまま、こちらは別の入口として追加する(既存ページへの影響を避けるため)。
 * 明細の展開・キャッシュは不要なため、InventoryHistoryPanelより軽量な実装にしている。
 */
export function DeliveryNotePanel() {
  const confirm = useConfirm();
  // TSK-020: PDF の発行・送信・一括送信は更新の権限で確かめる(サーバーの /:id/pdf・send-email と同じ)
  const { canUpdate } = usePagePermissions();
  const history = useInventoryHistory(true, "shipment");
  const [csvError, setCsvError] = useState("");
  const { download: downloadDeliveryScheduleCsv, downloading } = useCsvDownload(
    {
      fileNamePrefix: "delivery_schedule",
      onError: setCsvError,
    },
  );

  // 納品書メール送信(方式A): 見積・受注・発注と同じ「選択して送信」。個別送信はモーダルで
  // 宛先を選択、一括送信はチェックボックスで選んだ行をまとめて配信する
  const [message, setMessage] = useState("");
  const [mailError, setMailError] = useState("");
  // 一括メール送信の選択(ページをまたいで保持)。検索条件が変わったら解除する。納品書の一覧(承認済みで取引先のあるものだけ選択可)
  const selection = useListSelection<ShipmentHeaderRecord>({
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
    isSelectable: (h) => h.status === "APPROVED" && !!h.partnerId,
  });
  const selectedIds = selection.selectedIds;
  // PERF-12: 条件に合う全件を選択(適用中の絞り込み。上限超過は 400 の案内をそのまま表示する)
  const selectAllMatching = useSelectAllMatching<ShipmentHeaderRecord>({
    selectAllPath: "/api/stock-shipments/select-all",
    listUrl: history.listUrl,
    addRows: selection.addRows,
  });
  const [isMailSending, setIsMailSending] = useState(false);
  const [mailModalTarget, setMailModalTarget] =
    useState<ShipmentHeaderRecord | null>(null);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [selectedContactId, setSelectedContactId] = useState("");
  // BUG-130: 会社設定で宛先を登録済み連絡先に限定しているか(ほかの帳票のメール送信と同じ)
  const [restrictToRegisteredContacts, setRestrictToRegisteredContacts] = useState(false);
  const [partnerContacts, setPartnerContacts] = useState<
    DeliveryNoteContactOption[]
  >([]);
  // 送信先の担当者マスタの読み込みに失敗したか(モーダルの中の通知と「再読み込み」に使う)
  const [contactsFailed, setContactsFailed] = useState(false);
  const loadMailContacts = async (header: ShipmentHeaderRecord) => {
    setContactsFailed(false);
    try {
      const data = await apiFetch<
        DeliveryNoteContactOption[] | { data: DeliveryNoteContactOption[] }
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

  const toggleSelect = (row: ShipmentHeaderRecord) => {
    selection.toggle(row);
  };

  const loadCompanySettings = useLoadCompanySettings();
  const handleOpenMailModal = async (header: ShipmentHeaderRecord) => {
    loadCompanySettings()
      .then((data) => setRestrictToRegisteredContacts(data?.is_otp_download_restricted_to_contacts === true))
      .catch(() => setRestrictToRegisteredContacts(false));
    setMailError("");
    setRecipientEmail("");
    setSelectedContactId("");
    setPartnerContacts([]);
    setMailModalTarget(header);
    if (!header.partnerId) return;
    await loadMailContacts(header);
  };

  // BUG-030: 納品書PDFの作成(作り直し)。承認時の自動作成に失敗した場合や、内容を直した後に使う
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const handleGeneratePdf = async (header: ShipmentHeaderRecord) => {
    setMailError("");
    setMessage("");
    setGeneratingId(header.id);
    try {
      const result = await issueReportPdf<{ message?: string }>("/api/stock-shipments", header.id, { defaultErrorMessage: "納品書PDFの作成に失敗しました" });
      setMessage(result.message || "納品書PDFを作成しました");
      await history.refetch();
    } catch (err) {
      setMailError(
        err instanceof Error ? err.message : "納品書PDFの作成に失敗しました",
      );
    } finally {
      setGeneratingId(null);
    }
  };

  const handleContactSelect = (contactId: string) => {
    setSelectedContactId(contactId);
    const contact = partnerContacts.find((c) => c.id === contactId);
    if (contact?.email) setRecipientEmail(contact.email);
  };

  const handleSingleSend = async () => {
    if (!mailModalTarget) return;
    if (!recipientEmail || !recipientEmail.includes("@")) {
      setMailError("有効な送信先メールアドレスを入力してください");
      return;
    }
    if (
      !(await confirm(
        `納品書 [ ${mailModalTarget.id} ] を以下の宛先へ送信しますか？\n送信先: ${recipientEmail}`,
      ))
    )
      return;

    setIsMailSending(true);
    setMailError("");
    try {
      const result = await sendWithIssuedPdf("/api/stock-shipments", mailModalTarget.id, () =>
        apiFetch<{ message?: string }>(
        `/api/stock-shipments/${mailModalTarget.id}/send-email`,
        {
          method: "POST",
          json: { recipientEmail },
          defaultErrorMessage: "メール送信に失敗しました",
        },
      ),
      );
      setMessage(result.message || "メールの送信を予約しました");
      setMailModalTarget(null);
      // 送信時に納品書PDFを作った場合に、一覧の表示(PDF の有無)を更新する
      await history.refetch();
    } catch (err) {
      setMailError(
        err instanceof Error ? err.message : "メール送信に失敗しました",
      );
    } finally {
      setIsMailSending(false);
    }
  };

  const handleBulkSend = async () => {
    if (selection.count === 0) return;
    const limitError = bulkSelectLimitError(selection.count);
    if (limitError) {
      setMailError(limitError);
      return;
    }
    if (
      !(await confirm(
        `選択した ${selectedIds.length} 件の納品書をメール一括送信しますか？`,
      ))
    )
      return;

    setIsMailSending(true);
    setMailError("");
    try {
      const result = await bulkSendWithIssuedPdf("/api/stock-shipments", selectedIds, (targetIds) =>
        apiFetch<{ message?: string }>(
        "/api/stock-shipments/bulk-send-email",
        {
          method: "POST",
          json: { shipmentHeaderIds: targetIds },
          defaultErrorMessage: "メール一括送信に失敗しました",
        },
      ),
      );
      setMessage(result.message || "メールの一括送信を予約しました");
      selection.clear();
    } catch (err) {
      setMailError(
        err instanceof Error ? err.message : "メール一括送信に失敗しました",
      );
    } finally {
      setIsMailSending(false);
    }
  };

  // lockedType="shipment"相当の使い方のため、headers は常に ShipmentHeaderRecord[] で渡ってくる
  const shipmentHeaders = history.headers as unknown as ShipmentHeaderRecord[];
  // 取引先の名前は、一覧に出している伝票の取引先の id だけ読む(PERF-13)
  const partnerName = usePartnerNames(shipmentHeaders.map((h) => h.partnerId));

  return (
    <div className="space-y-4">
      <MessageBanner
        message={message}
        error={mailError || csvError || history.detailError}
      />
      <MasterLoadErrorNotice failures={history.masterLoadFailures} />

      {/* BUG-076: 単価・金額が出るのは、受注とつながった出庫だけ(仕様) */}
      <p className="text-xs text-slate-700 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
        納品書の単価・金額は、受注から作った出庫(受注の明細とつながった明細)だけに印字します。
        受注を使わずに登録した出庫・CSV で取り込んだ出庫の明細は、単価・金額が空欄になります。
      </p>

      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-sm text-slate-800 block mb-1">
              出荷日(From)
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
              出荷日(To)
            </label>
            <input
              type="date"
              value={history.dateTo}
              onChange={(e) => history.setDateTo(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="text-sm text-slate-800 block mb-1">得意先</label>
            {/* 取引先は候補検索で選ぶ(PERF-13) */}
            <PartnerSearchSelect
              ariaLabel="得意先"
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
              shipmentHeaders.length > 0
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
                    checked={selection.isPageAllSelected(shipmentHeaders)}
                    indeterminate={selection.isPageIndeterminate(shipmentHeaders)}
                    disabled={!canUpdate}
                    onChange={() => selection.togglePage(shipmentHeaders)}
                  />
                ),
              }
            : c,
        )}
        data={shipmentHeaders}
        loading={history.loading}
        emptyMessage="該当するデータはありません"
        sortBy={history.sortBy}
        sortDirection={history.sortDirection}
        sortKeys={history.sortKeys}
        onSortChange={history.setSort}
        renderRow={(h) => {
          const canIssue = h.status === "APPROVED" && !!h.partnerId;
          // BUG-030: PDF が無くても、送信の時に作るため送信できる
          const canSendMail = canIssue;
          return (
            <tr
              key={h.id}
              className="border-b border-slate-100 hover:bg-slate-50"
            >
              <td className="px-4 py-3 text-center">
                <input
                  type="checkbox"
                  disabled={!canSendMail || !canUpdate}
                  checked={selectedIds.includes(h.id)}
                  onChange={() => toggleSelect(h)}
                  className="disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                />
              </td>
              <td className="px-4 py-3 font-mono text-slate-700">{h.id}</td>
              <td className="px-4 py-3">{h.shippedDate?.slice(0, 10)}</td>
              <td className="px-4 py-3">{partnerName(h.partnerId) || "-"}</td>
              <td className="px-4 py-3 whitespace-nowrap">
                {h.salesOrderId ? <SourceDocumentLink kind="sales_order" id={h.salesOrderId} /> : <span className="text-slate-500">-</span>}
              </td>
              <td className="px-4 py-3">
                <StatusBadge {...getApprovalResultStatus(h.status)} />
              </td>
              <td className="px-4 py-3 text-right">
                {!canIssue ? (
                  <span className="text-slate-500">-</span>
                ) : (
                  <div className="flex flex-wrap justify-end gap-2">
                    {/* PERF-07 B-6: 納品書は出庫の確定の時に自動では作らないため、未発行を分かるようにする */}
                    {!h.deliveryNoteR2Path && (
                      <span className="self-center rounded bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-900">
                        未発行
                      </span>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={generatingId === h.id || !canUpdate}
                      onClick={() => void handleGeneratePdf(h)}
                    >
                      {generatingId === h.id
                        ? "作成中..."
                        : h.deliveryNoteR2Path
                          ? "🔄 PDFを作り直す"
                          : "📄 納品書PDFを作成"}
                    </Button>
                    {h.deliveryNoteR2Path && (
                      <button
                        type="button"
                        onClick={() =>
                          window.open(
                            `/api/stock-shipments/${h.id}/delivery-note`,
                            "_blank",
                          )
                        }
                        className="text-xs bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded font-bold cursor-pointer"
                      >
                        📄 納品書PDF
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() =>
                        void downloadDeliveryScheduleCsv(
                          `/api/stock-shipments/${h.id}/delivery-schedule-csv`,
                        )
                      }
                      className="text-xs bg-sky-600 hover:bg-sky-700 text-white px-3 py-1.5 rounded font-bold cursor-pointer disabled:opacity-50"
                    >
                      📅 CSV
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

      {mailModalTarget && (
        <DeliveryNoteMailModal
          shipmentHeaderId={mailModalTarget.id}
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
          error={mailError}
        />
      )}

      <Pagination
        page={history.page}
        totalPages={history.totalPages}
        total={history.total}
        limit={history.limit}
        onPageChange={history.setPage}
        onLimitChange={history.setLimit}
      />
    </div>
  );
}
