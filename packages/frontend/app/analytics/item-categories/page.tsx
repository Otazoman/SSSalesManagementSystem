"use client";

import { useState } from "react";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { Button } from "../../_shared/ui/Button";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { MasterLoadErrorNotice } from "../../_shared/ui/MasterLoadErrorNotice";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import type { ItemCategoryRecord } from "shared/analytics/item-categories";
import { useItemCategories } from "./_hooks/useItemCategories";
import { ItemCategoryFormModal } from "./_components/ItemCategoryFormModal";
import { ItemCategoryTable } from "./_components/ItemCategoryTable";
import { ItemAssignmentPanel } from "./_components/ItemAssignmentPanel";
import { ItemCategoryCsvPanel } from "./_components/ItemCategoryCsvPanel";

/** 品目の分類(分析用)。分析の集計の単位「品目の分類」に使う。承認の対象にしない */
export default function AnalyticsItemCategoriesPage() {
  const { canRead, canCreate, canUpdate, canDelete, loading: permsLoading } = usePagePermissions();
  const vm = useItemCategories(canRead);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ItemCategoryRecord | null>(null);

  if (permsLoading) return <LoadingGate />;
  if (!canRead) return <AccessDeniedInline />;

  const selected = vm.rows.find((r) => r.code === vm.selectedCode) ?? null;
  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (row: ItemCategoryRecord) => {
    setEditing(row);
    setFormOpen(true);
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="🏷️ 品目の分類(分析用)"
        description={
          <>
            分析の集計で使う品目の分類を管理します。1つの品目を複数の分類に入れられます。品目マスタの区分とは別で、承認の対象ではありません。
          </>
        }
        actions={
          canCreate ? (
            <Button variant="primary" size="sm" onClick={openCreate} disabled={vm.busy}>
              ➕ 分類の新規登録
            </Button>
          ) : undefined
        }
      />

      <MessageBanner message={vm.message} error={vm.error} />
      <MasterLoadErrorNotice failures={vm.masterLoadFailures} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input
            type="checkbox"
            checked={vm.includeInactive}
            onChange={(e) => vm.setIncludeInactive(e.target.checked)}
            className="h-4 w-4"
          />
          無効の分類も表示する
        </label>
        <span className="text-xs font-bold text-slate-800">分類 {vm.rows.length} 件</span>
      </div>

      <ItemCategoryTable
        rows={vm.rows}
        selectedCode={vm.selectedCode}
        canUpdate={canUpdate}
        canDelete={canDelete}
        busy={vm.busy}
        onSelect={(code) => void vm.selectCategory(code)}
        onEdit={openEdit}
        onDelete={(row) => void vm.deleteCategory(row)}
      />

      {selected && (
        <ItemAssignmentPanel
          code={selected.code}
          name={selected.name}
          draft={vm.draft}
          loading={vm.loadingItems}
          loaded={vm.itemsLoaded}
          dirty={vm.dirty}
          busy={vm.busy}
          canUpdate={canUpdate}
          onChange={vm.setDraft}
          onSave={() => void vm.saveItems()}
          onClose={() => void vm.selectCategory(null)}
        />
      )}

      <ItemCategoryCsvPanel
        canRead={canRead}
        canCreate={canCreate}
        canUpdate={canUpdate}
        busy={vm.busy}
        downloading={vm.downloading}
        importing={vm.importing}
        onDownloadCategories={() => void vm.downloadCategories()}
        onDownloadAssignments={() => void vm.downloadAssignments()}
        onImportCategories={(e) => void vm.importCategories(e)}
        onImportAssignments={(e) => void vm.importAssignments(e)}
      />

      {formOpen && (
        <ItemCategoryFormModal
          editing={editing}
          busy={vm.busy}
          onClose={() => setFormOpen(false)}
          onCreate={vm.createCategory}
          onUpdate={vm.updateCategory}
        />
      )}
    </div>
  );
}
