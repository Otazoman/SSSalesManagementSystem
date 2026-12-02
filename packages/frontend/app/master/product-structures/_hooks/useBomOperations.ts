import type { ApplicantDepartmentOption } from "../../../types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { useBomPageState } from "./useBomPageState";
import { useBomForm } from "./useBomForm";
import { useBomStructureList } from "./useBomStructureList";
import { useBomTreeView } from "./useBomTreeView";
import { useBomCsv } from "./useBomCsv";
import { useBomActions } from "./useBomActions";

// 画面用の関数・定数の既存の取り込み元(テストや画面部品)を変えないための再公開
export { formatToInputDate, getPeriodStatus } from "./bom-date";

interface UseBomOperationsProps {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isItemStructureWfEnabled?: boolean;
  departments?: ApplicantDepartmentOption[];
}

// 品目構成(BOM)画面の組み合わせ役。役割ごとの hook(_hooks/useBom*.ts)を呼び、画面に必要な値を返す
export function useBomOperations({
  canRead,
  canCreate,
  canUpdate,
  canDelete,
  isItemStructureWfEnabled = false,
  departments = [],
}: UseBomOperationsProps) {
  const confirm = useConfirm();
  const page = useBomPageState({ isItemStructureWfEnabled });
  const form = useBomForm({ isItemStructureWfEnabled, departments, page });
  const list = useBomStructureList({ canRead, page });
  const tree = useBomTreeView({
    structures: list.structures,
    treeTargetParentId: page.treeTargetParentId,
    treeTargetRevision: page.treeTargetRevision,
  });

  const canCsvAction = canCreate || canUpdate;
  const csv = useBomCsv({
    canCsvAction,
    isItemStructureWfEnabled,
    page,
    loadLookups: list.loadLookups,
    syncStructures: list.syncStructures,
  });
  const actions = useBomActions({
    canCreate,
    canUpdate,
    canDelete,
    isItemStructureWfEnabled,
    page,
    form,
    confirm,
    loadLookups: list.loadLookups,
    syncStructures: list.syncStructures,
  });

  return {
    structures: list.structures,
    allItems: list.allItems,
    bomParents: list.bomParents,
    displayedStructures: list.displayedStructures,
    bomTree: tree.bomTree,
    totalTreeBomCost: tree.totalTreeBomCost,
    totalCount: list.totalCount,
    filteredCount: list.filteredCount,
    sortBy: page.sortKeys[0]?.key ?? null,
    sortDirection: page.sortKeys[0]?.direction ?? "asc",
    sortKeys: page.sortKeys,
    setSort: page.setSort,
    isSubmitting: page.isSubmitting,
    showForm: form.showForm,
    setShowForm: form.setShowForm,
    editingId: form.editingId,
    editingRecord: form.editingRecord,
    isStructureCurrentlyLocked: form.isStructureCurrentlyLocked,
    parentItemId: form.parentItemId,
    setParentItemId: form.setParentItemId,
    childItemId: form.childItemId,
    setChildItemId: form.setChildItemId,
    quantityRequired: form.quantityRequired,
    setQuantityRequired: form.setQuantityRequired,
    revision: form.revision,
    setRevision: form.setRevision,
    validFrom: form.validFrom,
    setValidFrom: form.setValidFrom,
    validTo: form.validTo,
    setValidTo: form.setValidTo,
    memo: form.memo,
    setMemo: form.setMemo,
    status: form.status,
    setStatus: form.setStatus,
    searchParentId: page.searchParentId,
    setSearchParentId: page.setSearchParentId,
    searchChildId: page.searchChildId,
    setSearchChildId: page.setSearchChildId,
    filterStatus: page.filterStatus,
    setFilterStatus: page.setFilterStatus,
    treeTargetParentId: page.treeTargetParentId,
    setTreeTargetParentId: page.setTreeTargetParentId,
    treeTargetRevision: page.treeTargetRevision,
    setTreeTargetRevision: page.setTreeTargetRevision,
    filterPeriod: page.filterPeriod,
    setFilterPeriod: page.setFilterPeriod,
    message: page.message,
    error: page.error,
    applicantDepartmentSurrogateId: form.applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId: form.setApplicantDepartmentSurrogateId,
    canCsvAction,
    handleClearSearch: list.handleClearSearch,
    handleClearForm: form.handleClearForm,
    handleSelectEdit: form.handleSelectEdit,
    handleSubmit: actions.handleSubmit,
    handleDeleteLink: actions.handleDeleteLink,
    handleSuspend: actions.handleSuspend,
    handleDownloadCsv: csv.handleDownloadCsv,
    handleImportCsv: csv.handleImportCsv,
  };
}
