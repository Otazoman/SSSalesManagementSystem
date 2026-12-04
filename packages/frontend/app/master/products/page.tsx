// app/products/page.tsx
"use client";

import { useState, useEffect, useMemo } from "react";
import useSWR from "swr";
import { MasterFormModal } from "../../_shared/ui/MasterFormModal";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { Button } from "../../_shared/ui/Button";
import { useSearchParams } from "next/navigation";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import {
  ItemRecord,
  AccountLookup,
  UnitLookup,
  TaxCategoryLookup,
} from "./_types";
import { SearchPanel } from "./_components/SearchPanel";
import { ProductForm } from "./_components/ProductForm";
import { CsvImportPanel } from "./_components/CsvImportPanel";
import { ProductTable } from "./_components/ProductTable";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { usePaginatedList } from "../../_shared/hooks/use-paginated-list";
import { usePaginationSetting } from "../../_shared/hooks/use-pagination-setting";
import { useCsvDownload } from "../../_shared/hooks/use-csv-download";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { StatusTabs } from "../../_shared/ui/StatusTabs";
import { Pagination } from "../../_shared/ui/Pagination";
import { useConfirm } from "../../_shared/hooks/use-confirm";
import { swrFetcher } from "../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";

interface PartnerLookup {
  id: string;
  name: string;
  type: "CUSTOMER" | "SUPPLIER" | "BOTH";
}

/** SWR の読み込み関数(apiFetch と同じ動き) */
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

// 選択肢のマスタは、以前の Promise.all と同じ読み込み先・同じエラーの記録。各マスタは独立して読む
const LOOKUP_SWR_OPTIONS = {
  ...MASTER_SWR_OPTIONS,
  onError: (e: unknown) => console.error("マスタ取得エラー", e),
};
const NO_UNITS: UnitLookup[] = [];
const NO_ACCOUNTS: AccountLookup[] = [];
const NO_TAX_CATEGORIES: TaxCategoryLookup[] = [];
const NO_PARTNERS: PartnerLookup[] = [];

export default function AdminProductsPage() {
  const confirm = useConfirm();
  const {
    canCreate,
    canRead,
    canUpdate,
    canDelete,
    isProductWfEnabled,
    departments,
    loading,
  } = usePagePermissions();

  const { paginationEnabled, loading: paginationSettingLoading } = usePaginationSetting();

  // 初期マスタデータ（商品一覧以外の選択肢）。権限の確認が終わってから読む(MASTER: 5分キャッシュ)
  const lookupsEnabled = !loading && canRead;
  const { data: partnerLookups } = useSWR<PartnerLookup[]>(
    lookupsEnabled ? "/api/partners?status=active" : null,
    fetchJson<PartnerLookup[]>,
    LOOKUP_SWR_OPTIONS,
  );
  const { data: unitLookups } = useSWR<UnitLookup[]>(
    lookupsEnabled ? "/api/units" : null,
    fetchJson<UnitLookup[]>,
    LOOKUP_SWR_OPTIONS,
  );
  const { data: accountLookups } = useSWR<AccountLookup[]>(
    lookupsEnabled ? "/api/accounts" : null,
    fetchJson<AccountLookup[]>,
    LOOKUP_SWR_OPTIONS,
  );
  const { data: taxLookups } = useSWR<TaxCategoryLookup[]>(
    lookupsEnabled ? "/api/tax-categories" : null,
    fetchJson<TaxCategoryLookup[]>,
    LOOKUP_SWR_OPTIONS,
  );
  const suppliers = useMemo(
    () => (partnerLookups ?? NO_PARTNERS).filter((c) => c.type === "SUPPLIER"),
    [partnerLookups],
  );
  const units = unitLookups ?? NO_UNITS;
  const accounts = accountLookups ?? NO_ACCOUNTS;
  const taxCategories = taxLookups ?? NO_TAX_CATEGORIES;

  // 検索・フィルタリングState
  const [filterStatus, setFilterStatus] = useState<string>(
    isProductWfEnabled ? "temporary" : "active",
  );

  useEffect(() => {
    if (isProductWfEnabled === true) {
      setFilterStatus("temporary");
    }
  }, [isProductWfEnabled]);
  const [searchId, setSearchId] = useState("");
  const [searchName, setSearchName] = useState("");
  const [searchNameMode, setSearchNameMode] = useState<"partial" | "exact">(
    "partial",
  );
  const [searchBarcode, setSearchBarcode] = useState("");
  const [searchFilter, setSearchFilter] = useState("");

  // フォームUI制御State
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeFormData, setActiveFormData] = useState<ItemRecord | null>(null);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // データ一覧のフェッチ＆同期
  const searchParams = new URLSearchParams();
  if (filterStatus && filterStatus !== "all")
    searchParams.set("status", filterStatus);
  if (searchId) searchParams.set("id", searchId);
  if (searchName) searchParams.set("name", searchName);
  if (searchNameMode) searchParams.set("nameMode", searchNameMode);
  if (searchBarcode) searchParams.set("barcode", searchBarcode);
  if (searchFilter) searchParams.set("filter", searchFilter);

  const {
    items,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    refetch: syncItems,
    sortBy,
    sortDirection,
    sortKeys,
    setSort,
  } = usePaginatedList<ItemRecord>(`/api/products?${searchParams.toString()}`, {
    paginationEnabled,
    enabled: canRead && !loading && !paginationSettingLoading,
    cachePreset: "master",
  });

  const { download: downloadCsv } = useCsvDownload({
    fileNamePrefix: "products_master",
    onError: () => setError("CSVダウンロードに失敗しました"),
  });

  // 差戻し履歴画面の「修正して再提出」からの遷移(?editId=xxx)を受けて自動的に編集フォームを開く
  // (以前は単位マスタ等に無く、差戻し修正が正しく該当レコードを開けない不具合があった。
  // 商品マスタにも同じ処理が抜けていたため追加)
  // BUG-124: Hook は早期 return(読み込み中・権限なし)より前で呼ぶ(呼ぶ Hook の数が変わると画面が落ちるため)。
  // 編集フォームを開く処理は handleEditInit と同じ内容(handleEditInit は早期 return の後で定義しているため、ここでは直接書く)
  const urlSearchParams = useSearchParams();
  const urlEditId = urlSearchParams.get("editId");

  useEffect(() => {
    if (urlEditId && items.length > 0) {
      const target = items.find((i) => i.id === urlEditId);
      if (target) {
        setActiveFormData(target);
        setEditingId(target.id);
        setShowForm(true);
        const url = new URL(window.location.href);
        url.searchParams.delete("editId");
        window.history.replaceState({}, "", url.pathname);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlEditId, items]);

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

  const handleClearSearch = () => {
    setSearchId("");
    setSearchName("");
    setSearchNameMode("partial");
    setSearchBarcode("");
    setSearchFilter("");
  };

  const handleFormClear = () => {
    setActiveFormData(null);
    setEditingId(null);
  };

  const handleEditInit = (item: ItemRecord) => {
    setActiveFormData(item);
    setEditingId(item.id);
    setShowForm(true);
  };

  // 無効化。取引先・単位等と同じく、承認機能有効時は直接無効化せず承認申請を経由する。
  const handleSuspend = async (item: ItemRecord) => {
    // TSK-020: 無効化のボタンと同じ条件(承認機能が有効な時は本体の書き込みと削除の両方の権限、無効な時は削除の権限)
    if (!(canDelete && (!isProductWfEnabled || canUpdate))) return;
    if (!(await confirm(`「${item.name}」の利用を停止(無効化)しますか？`))) return;

    try {
      if (isProductWfEnabled) {
        await apiFetch(`/api/products/${item.id}`, {
          method: "PUT",
          json: {
            name: item.name,
            isPurchased: item.isPurchased,
            isSales: item.isSales,
            isService: item.isService,
            baseUnitCode: item.baseUnitCode,
            taxCategoryCode: item.taxCategoryCode,
            productBarcode: item.productBarcode,
            accountCode: item.accountCode,
            memo: item.memo,
            standardSalesPrice: item.standardSalesPrice || 0,
            standardPurchasePrice: item.standardPurchasePrice || 0,
            supplierId: item.supplierId,
            supplierPartNumber: item.supplierPartNumber,
            attachments: item.attachments || [],
            status: "temporary",
          },
          defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
        });

        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_products",
            targetId: item.id,
            requestType: "UPDATE",
            payload: {
              name: item.name,
              isPurchased: item.isPurchased,
              isSales: item.isSales,
              isService: item.isService,
              baseUnitCode: item.baseUnitCode,
              taxCategoryCode: item.taxCategoryCode,
              productBarcode: item.productBarcode,
              accountCode: item.accountCode,
              memo: item.memo,
              standardSalesPrice: item.standardSalesPrice || 0,
              standardPurchasePrice: item.standardPurchasePrice || 0,
              supplierId: item.supplierId,
              supplierPartNumber: item.supplierPartNumber,
              attachments: item.attachments || [],
              status: "suspended",
              previousStatus: item.status,
            },
            comment: `品目[${item.id}] 無効化申請`,
          },
          defaultErrorMessage: "無効化の申請に失敗しました",
        });

        setMessage("品目の無効化をワークフローへ申請しました(承認待ちロック)");
      } else {
        await apiFetch(`/api/products/${item.id}/suspend`, { method: "POST" });
      }
      void syncItems();
    } catch (e) {
      if (e instanceof Error) setError(e.message);
    }
  };

  const handlePurge = async (id: string, name: string) => {
    if (!canDelete) return;
    if (!(await confirm(`⚠️ 警告: 品目「${name}」をマスタから完全に消去しますか？`)))
      return;

    try {
      await apiFetch(`/api/products/${id}`, {
        method: "DELETE",
        defaultErrorMessage: "物理削除に失敗しました",
      });

      setMessage(`品目「${name}」を完全に削除しました`);
      void syncItems();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    }
  };

  const handleDownloadCsv = async () => {
    if (!canCreate && !canUpdate) return;
    await downloadCsv(`/api/products/csv-download?${searchParams.toString()}`);
  };

  return (
    <div className="w-full space-y-6">
      {/* 画面ヘッダー */}
      <PageHeader
        title="📦 品目マスタ"
        description="品目属性、自動仕訳用勘定科目、および承認ステータスを統合管理します。"
        actions={
          <>
            <Button
              variant="success"
              size="sm"
              className="border"
              onClick={handleDownloadCsv}
              disabled={!canCreate && !canUpdate}
            >
              {!canCreate && !canUpdate
                ? "🔒 CSVダウンロード権限なし"
                : "📥 CSVダウンロード"}
            </Button>
          </>
        }
      />

      <MessageBanner message={message} error={error} />

      {/* 検索パネル */}
      <SearchPanel
        searchId={searchId}
        setSearchId={setSearchId}
        searchName={searchName}
        setSearchName={setSearchName}
        searchNameMode={searchNameMode}
        setSearchNameMode={setSearchNameMode}
        searchBarcode={searchBarcode}
        setSearchBarcode={setSearchBarcode}
        searchFilter={searchFilter}
        setSearchFilter={setSearchFilter}
        onClear={handleClearSearch}
      />

      {/* サブバー */}
      <div className="flex flex-wrap justify-between items-center bg-slate-50 p-3 rounded-lg border border-slate-200 gap-4">
        <div className="min-w-96 shrink-0">
          <StatusTabs
            options={[
              { value: "active", label: "🟢 有効" },
              { value: "temporary", label: "🟡 仮登録" },
              { value: "suspended", label: "🔴 無効" },
              { value: "all", label: "🌐 すべて" },
            ]}
            value={filterStatus}
            onChange={setFilterStatus}
          />
        </div>
        <div className="flex items-center space-x-4">
          <span className="text-xs font-bold text-slate-700 bg-white border px-2.5 py-1.5 rounded shadow-sm">
            該当件数:{" "}
            <span className="text-indigo-600 font-mono text-sm">{total}</span>{" "}
            件
          </span>
          <Button
            size="sm"
            onClick={() => setShowForm(true)}
            disabled={!canCreate}
          >
            ➕ 新規品目個別登録・CSVインポート
          </Button>
        </div>
      </div>

{/* REQ-024: 登録・編集の入力欄はモーダルで開く(一覧はモーダルの後ろに残る) */}
      {showForm && (
        <MasterFormModal
          title={editingId ? "品目の編集" : "品目の新規登録・CSVインポート"}
          onClose={() => {
            handleFormClear();
            setShowForm(false);
          }}
          error={error}
          message={message}
        >
          {() => (
            <>
          <ProductForm
            editingId={editingId}
            onClear={handleFormClear}
            onSuccess={(msg) => {
              setMessage(msg);
              void syncItems();
            }}
            onError={(msg) => setError(msg)}
            accounts={accounts}
            units={units}
            suppliers={suppliers}
            taxCategories={taxCategories}
            canCreate={canCreate}
            canUpdate={canUpdate}
            isProductWfEnabled={isProductWfEnabled}
            departments={departments}
            initialData={activeFormData}
          />
          {!editingId ? (
            <CsvImportPanel
              canCreate={canCreate}
              isProductWfEnabled={isProductWfEnabled}
              onSuccess={(msg) => setMessage(msg)}
              onError={(msg) => setError(msg)}
              onImportComplete={() => void syncItems()}
            />
          ) : (
            <div className="bg-white p-6 rounded-lg border border-slate-200 flex flex-col justify-center items-center text-center text-slate-700">
              <span className="text-xl mb-1">📝</span>
              <p className="text-[11px] font-medium">
                個別レコードの「変更」修正モード中は、CSV一括インポートを実行できません。
              </p>
            </div>
          )}
</>
          )}
        </MasterFormModal>
      )}

      {/* データ一覧テーブル */}
      <ProductTable
        items={items}
        accounts={accounts}
        suppliers={suppliers}
        taxCategories={taxCategories}
        canUpdate={canUpdate}
        canDelete={canDelete}
        // TSK-020: 承認機能が有効な時の無効化は、本体の書き込み(PUT)と申請(削除の権限)の両方を呼ぶ
        canSuspend={canDelete && (!isProductWfEnabled || canUpdate)}
        onEdit={handleEditInit}
        onSuspend={handleSuspend}
        onPurge={handlePurge}
        sortBy={sortBy}
        sortDirection={sortDirection}
        sortKeys={sortKeys}
        onSortChange={setSort}
      />

      <Pagination
        paginationEnabled={paginationEnabled}
        page={page}
        totalPages={totalPages}
        total={total}
        limit={limit}
        onPageChange={setPage}
        onLimitChange={setLimit}
      />
    </div>
  );
}
