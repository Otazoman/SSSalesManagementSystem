"use client";

import { useState } from "react";
import { MasterFormModal } from "../../_shared/ui/MasterFormModal";
import { useDeepLinkId } from "../../_shared/hooks/use-deep-link-id";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { Button } from "../../_shared/ui/Button";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import {
  ItemReorderSettingRecord,
  WarehouseLookup,
} from "./_types";
import { ItemReorderSettingForm } from "./_components/ItemReorderSettingForm";
import { ItemReorderSettingCsvImport } from "./_components/ItemReorderSettingCsvImport";
import { ItemReorderSettingTable } from "./_components/ItemReorderSettingTable";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { useMasterList } from "../_shared/use-master-list";
import { useMasterLoadErrors } from "../../_shared/hooks/use-master-load-errors";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";
import { usePaginatedList } from "../../_shared/hooks/use-paginated-list";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { todayJst } from "shared/date/jst-date";
import { useConfirm } from "../../_shared/hooks/use-confirm";

export default function ItemReorderSettingsPage() {
  const confirm = useConfirm();
  const { canCreate, canRead, canUpdate, canDelete, loading, isItemReorderSettingWfEnabled, departments = [] } =
    usePagePermissions();
  // BUG-098: 申請部門(複数の部門に所属する時に選ぶ。選ぶまでは所属部門の先頭。単位マスタと同じ)
  const [selectedDepartmentId, setApplicantDepartmentSurrogateId] = useState<string | null>(null);
  const applicantDepartmentSurrogateId = selectedDepartmentId ?? departments[0]?.surrogateId ?? null;

  const [showForm, setShowForm] = useState(false);
  // マスタ選択肢(倉庫)。品目は全件を読まず、フォームの候補検索で選ぶ(PERF-13)
  const { items: warehouses, error: warehousesError, mutate: mutateWarehouses } = useMasterList<WarehouseLookup>(
    !loading && canRead ? "/api/warehouses" : null,
    "倉庫マスタ",
  );
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "倉庫マスタ", error: warehousesError, retry: mutateWarehouses },
  ]);
  const [editingData, setEditingData] =
    useState<ItemReorderSettingRecord | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // PERF-12: この画面には画面上のページネーションUIが無く、Backendも page を無視して全件を返すため withPaging:false で全件取得する
  // (ヘッダクリックソートの横展開のみが目的、一覧の取得方式自体は変更しない)
  const {
    items: settings,
    refetch: loadSettings,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<ItemReorderSettingRecord>("/api/item-reorder-settings", {
    withPaging: false,
    enabled: canRead && !loading,
    cachePreset: "master",
  });

  const onSelectRow = (s: ItemReorderSettingRecord) => {
    setEditingData(s);
    setShowForm(true);
  };

  const handleCloseForm = () => {
    setEditingData(null);
    setShowForm(false);
  };

  // BUG-098: 承認履歴の「修正して再申請」・承認のプレビューの「伝票を開く」(?editId=xxx)で、その設定の編集フォームを開く
  // (他画面からの ID 指定の共通の入口 useDeepLinkId を使う。一覧を読み込んだ後に1回だけ開く)
  useDeepLinkId(
    "editId",
    (id) => {
      const target = settings.find((s) => s.id === id);
      if (target) {
        setEditingData(target);
        setShowForm(true);
      }
    },
    !loading && canRead && settings.length > 0,
  );


  const handleDelete = async (s: ItemReorderSettingRecord) => {
    if (!canDelete) return;
    if (
      !(await confirm(
        `発注点/安全在庫設定 [${s.itemName} / ${s.warehouseName}] を削除しますか？`,
      ))
    )
      return;
    setError("");
    setMessage("");
    try {
      await apiFetch(`/api/item-reorder-settings/${s.id}`, {
        method: "DELETE",
        defaultErrorMessage: "削除に失敗しました",
      });
      setMessage("発注点/安全在庫設定を削除しました");
      if (editingData?.id === s.id) handleCloseForm();
      await loadSettings();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };

  const handleDownloadCsv = async () => {
    setMessage("⌛ CSVファイルを生成中...");
    try {
      const res = await fetch("/api/item-reorder-settings/csv-download", {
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
        `item_reorder_settings_export_${todayJst()}.csv`,
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setMessage("📊 CSVファイルのダウンロードが完了しました");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "CSVのダウンロード中にエラーが発生しました",
      );
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    setIsSubmitting(true);
    setError("");
    setMessage("");
    const formData = new FormData();
    formData.append("file", file);
    try {
      const data = await apiFetch<{ message?: string }>(
        "/api/item-reorder-settings/bulk-register",
        {
          method: "POST",
          body: formData,
          defaultErrorMessage: "インポートに失敗しました",
        },
      );
      setMessage(data.message || "CSVインポートが完了しました");
      await loadSettings();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return <LoadingGate />;
  }

  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  return (
    <div className="w-full space-y-6 text-slate-900">
      {/* ヘッダー */}
      <PageHeader
        title="📉 発注点/安全在庫マスタ"
        description="品目×倉庫単位で発注点・安全在庫を設定し、欠品自動提案(購買申請)の基準として使用します。"
        actions={
          <>
            <Button
              variant="success"
              size="sm"
              className="border disabled:border-slate-300"
              onClick={handleDownloadCsv}
              disabled={!canRead || isSubmitting}
            >
              📥 CSVダウンロード
            </Button>
          </>
        }
      />

      <MessageBanner message={message} error={error} />
      <MasterLoadErrorNotice failures={masterLoadFailures} />

      {/* サブバー(該当件数 ＋ フォーム開閉ボタン、他マスタと揃えたスタイル) */}
      <div className="flex justify-end items-center bg-slate-50 p-3 rounded-lg border border-slate-200 gap-4">
        <span className="text-xs font-bold text-slate-700 bg-slate-200/60 px-2.5 py-1 rounded-full shrink-0">
          📊 該当件数:{" "}
          <span className="text-sm font-black text-indigo-600">
            {settings.length}
          </span>{" "}
          件
        </span>
        <button
          onClick={() => setShowForm(true)}
          disabled={!canCreate}
          className={`text-xs px-3 py-1.5 rounded font-bold transition-colors shadow-sm ${
            canCreate
              ? "bg-indigo-600 text-white cursor-pointer hover:bg-indigo-700"
              : "bg-slate-300 text-slate-500 cursor-not-allowed"
          }`}
        >
          ➕ 新規個別登録・CSVインポート
        </button>
      </div>

      {/* 登録・編集フォーム & CSVインポート(他マスタと揃えた2列グリッド) */}
      {/* REQ-024: 登録・編集の入力欄はモーダルで開く(一覧はモーダルの後ろに残る) */}
      {showForm && (
        <MasterFormModal
          title={editingData ? "発注点/安全在庫の編集" : "発注点/安全在庫の新規登録・CSVインポート"}
          onClose={handleCloseForm}
          error={error}
          message={message}
        >
          {(requestClose) => (
            <>
          <ItemReorderSettingForm
            initialData={editingData}
            warehouses={warehouses}
            canCreate={canCreate}
            canUpdate={canUpdate}
            onSuccess={(msg) => {
              setMessage(msg);
              setEditingData(null);
              void loadSettings();
            }}
            onError={(msg) => setError(msg)}
            onClear={() => void requestClose()}
            isWfEnabled={isItemReorderSettingWfEnabled}
            departments={departments}
            applicantDepartmentSurrogateId={applicantDepartmentSurrogateId}
            setApplicantDepartmentSurrogateId={setApplicantDepartmentSurrogateId}
          />
          <ItemReorderSettingCsvImport
            canCreate={canCreate}
            isSubmitting={isSubmitting}
            onImportCsv={handleImportCsv}
            isWfEnabled={isItemReorderSettingWfEnabled}
          />
        </>
          )}
        </MasterFormModal>
      )}

      {/* データ一覧テーブル(全幅表示) */}
      <ItemReorderSettingTable
        settings={settings}
        editingData={editingData}
        canUpdate={canUpdate}
        canDelete={canDelete}
        onStartEdit={onSelectRow}
        onDelete={handleDelete}
        sortBy={sortBy}
        sortDirection={sortDirection}
        sortKeys={sortKeys}
        onSortChange={setSort}
      />
    </div>
  );
}
