import { useState } from "react";
import { usePagePermissions } from "../../../_shared/app/use-page-permission";
import { usePermissionContext } from "../../../_shared/app/permission-context";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { runBulkActionOneByOne, type BulkActionResponse } from "./bulk-action-one-by-one";
import { usePaginatedList } from "../../../_shared/hooks/use-paginated-list";
import { useListSelection } from "../../../_shared/hooks/use-list-selection";
import { useSelectAllMatching } from "../../../_shared/hooks/use-select-all-matching";
import { bulkSelectLimitError } from "../../../_shared/hooks/bulk-select-guard";
import { useWorkflowScreensAndUsers } from "../../_shared/useWorkflowScreensAndUsers";
import { WorkflowTask } from "../_types";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

export function useWorkflowTasks() {
  const confirm = useConfirm();
  const { user } = usePermissionContext();
  const { canRead, canUpdate, loading } = usePagePermissions();

  const [processingId, setProcessingId] = useState<string | null>(null);
  const [commentMap, setCommentMap] = useState<Record<string, string>>({});
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  const [bulkComment, setBulkComment] = useState("");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // 対象マスタ名の日本語表示・承認フロー進捗タイムラインの承認候補者解決
  // (申請履歴画面と共通、workflow/_shared/useWorkflowScreensAndUsers.ts)
  const { getTargetTypeJapanese, getEligibleApprovers } =
    useWorkflowScreensAndUsers(!loading && canRead);

  const {
    items: tasks,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    refetch: syncPendingTasks,
  } = usePaginatedList<WorkflowTask>(
    `/api/workflow-tasks/my-pending?userId=${user?.id ?? ""}`,
    { enabled: canRead && !loading && !!user?.id },
  );

  // 行選択(ページをまたいで保持する。検索条件が無い画面なので resetKey は固定)
  const selection = useListSelection<WorkflowTask>({
    getId: (t) => t.logId,
    resetKey: "",
  });
  const selectedLogIds = selection.selectedIds;
  // PERF-12: 自分の承認待ちの全件を選択(検索条件は無く、ユーザーの指定だけ)
  const selectAll = useSelectAllMatching<WorkflowTask>({
    selectAllPath: "/api/workflow-tasks/my-pending/select-all",
    listUrl:
      canRead && !loading && user?.id
        ? `/api/workflow-tasks/my-pending?userId=${user.id}`
        : null,
    addRows: selection.addRows,
  });

  // このページの全選択・全解除(checked は「このページを全選択」の希望状態)
  const handleSelectAll = (checked: boolean) => {
    if (checked !== selection.isPageAllSelected(tasks)) {
      selection.togglePage(tasks);
    }
  };

  // 個別選択トグル
  const handleSelectOne = (logId: string) => {
    const task = tasks.find((t) => t.logId === logId);
    if (task) selection.toggle(task);
  };

  // コメント更新
  const handleCommentChange = (logId: string, comment: string) => {
    setCommentMap((prev) => ({
      ...prev,
      [logId]: comment,
    }));
  };

  // 一括処理
  const handleBulkAction = async (
    actionType: "bulk-approve" | "bulk-remand",
  ) => {
    setError("");
    setMessage("");

    if (!canUpdate || !user?.id) {
      setError("決裁する権限がありません");
      return;
    }

    if (selectedLogIds.length === 0) {
      setError("一括処理を行うリクエストが選択されていません");
      return;
    }

    const limitError = bulkSelectLimitError(selectedLogIds.length);
    if (limitError) {
      setError(limitError);
      return;
    }

    const actionName =
      actionType === "bulk-approve" ? "一括承認" : "一括差戻し";
    if (
      !(await confirm(
        `選択された ${selectedLogIds.length} 件を ${actionName} してよろしいですか？`,
      ))
    ) {
      return;
    }

    setProcessingId("bulk");

    try {
      // TSK-016: 1件ずつ順に送る(承認は伝票の確定まで行うため、まとめて送ると D1 を使える回数の上限を超える)
      const resultMessage = await runBulkActionOneByOne(
        actionType,
        selectedLogIds,
        (logIds) =>
          apiFetch<BulkActionResponse>(`/api/workflow-tasks/${actionType}`, {
            method: "POST",
            json: { logIds, userId: user.id, comment: bulkComment || null },
            defaultErrorMessage: "一括処理に失敗しました",
          }),
        (done, total) => setMessage(`⌛ ${actionName}しています(${done}/${total}件)...`),
      );

      setMessage(resultMessage || `${actionName}が完了しました`);
      setBulkComment("");
      selection.clear();
      void syncPendingTasks();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setProcessingId(null);
    }
  };

  // 個別処理
  const handleAction = async (
    task: WorkflowTask,
    actionType: "approve" | "remand",
  ) => {
    setError("");
    setMessage("");

    if (!canUpdate || !user?.id) {
      setError("決裁する権限がありません");
      return;
    }

    if (
      !(await confirm(
        `この申請を${actionType === "approve" ? "承認" : "差戻し"}してよろしいですか？`,
      ))
    )
      return;

    setProcessingId(task.logId);

    const payload = {
      logId: task.logId,
      requestId: task.requestId,
      userId: user.id,
      comment: commentMap[task.logId] || null,
    };

    try {
      const data = await apiFetch<{ nextStepRoleName?: string | null }>(`/api/workflow-tasks/${actionType}`, {
        method: "POST",
        json: payload,
        defaultErrorMessage: "処理に失敗しました",
      });

      // REQ-023: 次の段に回った時は、その段のロール名を添える
      setMessage(
        actionType === "approve"
          ? `「${task.targetName}」の申請を承認しました${
              data?.nextStepRoleName ? `(次の段「${data.nextStepRoleName}」の承認待ちになりました)` : ""
            }`
          : `「${task.targetName}」の申請を差戻しました`,
      );

      setCommentMap((prev) => {
        const next = { ...prev };
        delete next[task.logId];
        return next;
      });

      selection.clear();
      void syncPendingTasks();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setProcessingId(null);
    }
  };

  const toggleExpandTask = (logId: string) => {
    setExpandedTaskId((prev) => (prev === logId ? null : logId));
  };

  return {
    tasks,
    loading,
    canRead,
    canUpdate,
    processingId,
    commentMap,
    expandedTaskId,
    selectedLogIds,
    clearSelection: selection.clear,
    selectAll,
    bulkComment,
    message,
    error,
    getTargetTypeJapanese,
    getEligibleApprovers,
    page,
    setPage,
    limit,
    setLimit,
    total,
    totalPages,
    setBulkComment,
    handleSelectAll,
    handleSelectOne,
    handleCommentChange,
    handleBulkAction,
    handleAction,
    toggleExpandTask,
  };
}
