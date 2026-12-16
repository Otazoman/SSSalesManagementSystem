import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import {
  ApprovalFlowRecord,
  RoleRecord,
  ScreenRecord,
  DepartmentOption,
  BuilderStep,
} from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher, revalidateSharedIfStale } from "../../../_shared/data/swr-provider";
import {
  SCREEN_PERMISSIONS_KEY,
  useScreenPermissionsData,
} from "../../../_shared/data/use-screen-permissions-data";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

interface UseApprovalFlowProps {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  loadingPermissions: boolean;
}

const ROLES_KEY = "/api/roles";
const DEPARTMENTS_KEY = "/api/departments?filter=active_and_future";

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useApprovalFlow({
  canRead,
  canCreate,
  canUpdate,
  loadingPermissions,
}: UseApprovalFlowProps) {
  const confirm = useConfirm();
  const { mutate } = useSWRConfig();
  const [filterStatus, setFilterStatus] = useState<
    "all" | "active" | "inactive"
  >("active");

  // ヘッダクリックソート(追加要望D)。filterStatusと同じくクライアント側フィルタの前段でサーバーに並び替えを依頼する。
  // 追加要望J-1-a(複合ソート): Shift+クリック(additive)で複数キーを追加できるよう、
  // `_shared/hooks/use-paginated-list.ts`と同じ設計(キー配列)に合わせる
  const [sortKeys, setSortKeys] = useState<{ key: string; direction: "asc" | "desc" }[]>([]);
  const setSort = useCallback((key: string, additive = false) => {
    setSortKeys((prev) => {
      if (additive) {
        const index = prev.findIndex((s) => s.key === key);
        if (index === -1) return [...prev, { key, direction: "asc" }];
        return prev.map((s, i) =>
          i === index ? { key, direction: s.direction === "asc" ? "desc" : "asc" } : s,
        );
      }
      const isOnlyKey = prev.length === 1 && prev[0].key === key;
      return isOnlyKey
        ? [{ key, direction: prev[0].direction === "asc" ? "desc" : "asc" }]
        : [{ key, direction: "asc" }];
    });
  }, []);

  // 一覧・ロール・部署は SWR で読む(画面を開いた時と、並び替えを変えた時)。
  // 一覧は filterStatus で絞らず全件を読む(クライアント側でフィルタする既存設計)
  const loadEnabled = !loadingPermissions && canRead;
  const flowsParams = new URLSearchParams();
  if (sortKeys.length > 0) {
    flowsParams.set("sortBy", sortKeys.map((s) => s.key).join(","));
    flowsParams.set("sortOrder", sortKeys.map((s) => s.direction).join(","));
  }
  const flowsKey = loadEnabled ? `/api/approval-flows?${flowsParams.toString()}` : null;
  const flowsRes = useSWR(flowsKey, fetchJson<ApprovalFlowRecord[]>, MASTER_SWR_OPTIONS);
  const rolesRes = useSWR(loadEnabled ? ROLES_KEY : null, fetchJson<RoleRecord[]>, masterSwrOptions("ロールマスタ"));
  const departmentsRes = useSWR(loadEnabled ? DEPARTMENTS_KEY : null, fetchJson<DepartmentOption[]>, masterSwrOptions("部署マスタ"));
  const flows = asList<ApprovalFlowRecord>(flowsRes.data);
  const roles = asList<RoleRecord>(rolesRes.data);
  const departmentOptions = asList<DepartmentOption>(departmentsRes.data);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [flowName, setFlowName] = useState("");
  const [requestType, setRequestType] = useState("");
  const [minAmount, setMinAmount] = useState("0");
  const [maxAmount, setMaxAmount] = useState("999999999");
  const [matchField, setMatchField] = useState("");
  const [matchValue, setMatchValue] = useState("");

  const [builderSteps, setBuilderSteps] = useState<BuilderStep[]>([]);
  // 選んだロール。未選択なら一覧の先頭のロール(読み込み後に先頭を選ぶ処理は、表示の時に決める)
  const [selectedRoleIdState, setSelectedRoleId] = useState("");
  const selectedRoleId = selectedRoleIdState || (roles[0]?.id ?? "");
  const [selectedDepartmentSurrogateId, setSelectedDepartmentSurrogateId] =
    useState<string | null>(null);
  const [stepName, setStepName] = useState("");
  const [stepMemo, setStepMemo] = useState("");

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // 画面一覧は SWR で読む(開いた時。失敗した時は空として扱う)
  // BUG-103: 承認フローはメニュー単位(入金は請求管理、支払の消込は支払管理などのメニューで作る)
  const { screens: screenData, error: screensError, mutate: mutateScreens } = useScreenPermissionsData<ScreenRecord>(loadEnabled, {
    onError: (err) => console.error("マスタデータの同期に失敗しました:", err),
  });
  const screens = useMemo(
    () =>
      (screenData ?? []).filter(
        (s) =>
          s.category === "daily_work" || s.category === "business_master",
      ),
    [screenData],
  );
  // 選択肢のマスタが読めなかった時に、画面上部へ通知するための一覧(ロール・部署・画面一覧)
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ロールマスタ", error: rolesRes.error, retry: rolesRes.mutate },
    { label: "部署マスタ", error: departmentsRes.error, retry: departmentsRes.mutate },
    { label: "画面一覧", error: screensError, retry: mutateScreens },
  ]);

  // 並び替えを変えた時は、画面一覧を30秒以上前に読んだものだけ読み直す(従来どおり。以内なら読まない)
  const prevSortKeysRef = useRef(sortKeys);
  useEffect(() => {
    if (prevSortKeysRef.current === sortKeys) return;
    prevSortKeysRef.current = sortKeys;
    if (loadEnabled) revalidateSharedIfStale(mutate, [SCREEN_PERMISSIONS_KEY]);
  }, [loadEnabled, sortKeys, mutate]);

  // 保存・無効化・復元・完全消去・CSV取込の後に、一覧・ロール・部署を読み直す(画面一覧は30秒以上前のものだけ)
  const syncFlowsAndRoles = async () => {
    revalidateSharedIfStale(mutate, [SCREEN_PERMISSIONS_KEY]);
    const [, , rolesNext] = await Promise.all([
      mutate((key) => typeof key === "string" && key.startsWith("/api/approval-flows?")),
      mutate(DEPARTMENTS_KEY),
      mutate<RoleRecord[]>(ROLES_KEY),
    ]);
    if (Array.isArray(rolesNext) && rolesNext.length > 0) setSelectedRoleId(rolesNext[0].id);
  };

  const addStepToBuilder = () => {
    if (!canCreate && !canUpdate) return;
    if (!selectedRoleId) return;
    setBuilderSteps([
      ...builderSteps,
      {
        approverRoleId: selectedRoleId,
        targetDepartmentSurrogateId: selectedDepartmentSurrogateId,
        stepName: stepName,
        memo: stepMemo,
      },
    ]);
    setStepMemo("");
    setStepName("");
    setSelectedDepartmentSurrogateId(null);
  };

  const removeStepFromBuilder = (idx: number) => {
    if (!canCreate && !canUpdate) return;
    setBuilderSteps(builderSteps.filter((_, i) => i !== idx));
  };

  const handleEditClick = (flow: ApprovalFlowRecord) => {
    if (!canUpdate) {
      setError("⚠️ あなたのロールには、このマスタを変更する権限がありません");
      return;
    }
    setEditingFlowId(flow.id);
    setFlowName(flow.name);
    setRequestType(flow.requestType);
    setMinAmount(String(flow.minAmount));
    setMaxAmount(String(flow.maxAmount));
    setMatchField(flow.matchField || "");
    setMatchValue(flow.matchValue || "");
    setBuilderSteps(
      flow.steps.map((s) => ({
        approverRoleId: s.approverRoleId,
        targetDepartmentSurrogateId: s.targetDepartmentSurrogateId || null,
        stepName: s.stepName || "",
        memo: s.memo || "",
      })),
    );
    setMessage(`「${flow.name}」の編集モードに入りました`);
    setError("");
  };

  // message はここでクリアしない: handleSubmitFlow/handleDisableFlow/handlePurgeFlowが
  // 成功メッセージをsetMessage()した直後にこの関数を呼ぶため、ここでクリアすると
  // 同期的なstate更新により成功メッセージが即座に空文字で上書きされてしまう。
  // 手動キャンセル時のメッセージクリアは呼び出し側(page.tsxのhandleCloseForm)で行う。
  const handleCancelEdit = () => {
    setEditingFlowId(null);
    setFlowName("");
    setRequestType("");
    setBuilderSteps([]);
    setMinAmount("0");
    setMaxAmount("999999999");
    setMatchField("");
    setMatchValue("");
    setError("");
    setSelectedDepartmentSurrogateId(null);
  };

  const { download } = useCsvDownload({
    fileNamePrefix: "approval_flows_export",
    onError: () => setError("CSVダウンロードに失敗しました"),
  });
  const handleCsvDownload = async () => {
    if (!canRead || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await download("/api/approval-flows/csv-download");
    } finally {
      setIsSubmitting(false);
    }
  };

  const { importCsv } = useCsvImport({
    onSuccess: syncFlowsAndRoles,
    onMessage: setMessage,
    onError: setError,
  });
  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canCreate || isSubmitting) return;
    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      await importCsv("/api/approval-flows/bulk-register", e);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitFlow = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setError("");
    setMessage("");

    if (editingFlowId && !canUpdate) {
      setError("この定義を変更する権限がありません");
      return;
    }
    if (!editingFlowId && !canCreate) {
      setError("新規に承認フローを追加する権限がありません");
      return;
    }

    if (builderSteps.length === 0) {
      setError("少なくとも1段階以上の承認ステップを組み立ててください");
      return;
    }

    if ((matchField.trim() === "") !== (matchValue.trim() === "")) {
      setError(
        "詳細マッチ条件は「対象フィールド」「期待値」の両方を入力するか、両方とも空欄にしてください",
      );
      return;
    }

    setIsSubmitting(true);
    const url = editingFlowId
      ? `/api/approval-flows/${editingFlowId}`
      : "/api/approval-flows/register";
    const method = editingFlowId ? "PUT" : "POST";

    try {
      await apiFetch(url, {
        method,
        json: {
          name: flowName,
          requestType,
          minAmount: Number(minAmount),
          maxAmount: Number(maxAmount),
          matchField: matchField.trim() || null,
          matchValue: matchValue.trim() || null,
          steps: builderSteps,
        },
        defaultErrorMessage: "処理に失敗しました",
      });
      setMessage(
        editingFlowId
          ? "承認フロー設定を上書き更新しました"
          : "動的承認ルート定義をマスタへ反映しました",
      );
      handleCancelEdit();
      void syncFlowsAndRoles();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "サーバー処理中にエラーが発生しました",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDisableFlow = async (id: string, name: string) => {
    if (!canUpdate || isSubmitting) return;
    if (!(await confirm(`本当に「${name}」を無効化しますか？`))) return;
    setIsSubmitting(true);
    try {
      await apiFetch(`/api/approval-flows/${id}/suspend`, { method: "POST" });
      setMessage("承認フロー設定を無効化しました");
      if (editingFlowId === id) handleCancelEdit();
      void syncFlowsAndRoles();
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRestoreFlow = async (flow: ApprovalFlowRecord) => {
    if (!canUpdate || isSubmitting) return;
    if (!(await confirm(`「${flow.name}」を再度有効に戻しますか？`))) return;
    setIsSubmitting(true);
    try {
      await apiFetch(`/api/approval-flows/${flow.id}`, {
        method: "PUT",
        json: {
          name: flow.name,
          requestType: flow.requestType,
          minAmount: flow.minAmount,
          maxAmount: flow.maxAmount,
          matchField: flow.matchField || null,
          matchValue: flow.matchValue || null,
          steps: flow.steps.map((s) => ({
            approverRoleId: s.approverRoleId,
            targetDepartmentSurrogateId: s.targetDepartmentSurrogateId || null,
            stepName: s.stepName || "",
            memo: s.memo || "",
          })),
          isActive: true,
        },
        defaultErrorMessage: "復元処理に失敗しました",
      });

      setMessage(`「${flow.name}」を再度有効化(復元)しました`);
      setError("");
      await syncFlowsAndRoles();
    } catch (err) {
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePurgeFlow = async (id: string, name: string) => {
    if (!canUpdate || isSubmitting) return;
    if (
      !(await confirm(
        `【警告】承認フロー「${name}」の全構成データを完全にDBから消去しますか？`,
      ))
    )
      return;
    setIsSubmitting(true);
    try {
      await apiFetch(`/api/approval-flows/${id}/purge`, {
        method: "DELETE",
        defaultErrorMessage: "完全消去に失敗しました",
      });
      setMessage("承認フロー設定を完全に消去しました");
      if (editingFlowId === id) handleCancelEdit();
      void syncFlowsAndRoles();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      console.error(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredFlows = flows.filter((f) => {
    if (filterStatus === "active") return f.isActive === true;
    if (filterStatus === "inactive") return f.isActive === false;
    return true;
  });

  return {
    flows,
    roles,
    screens,
    departmentOptions,
    masterLoadFailures,
    filterStatus,
    setFilterStatus,
    sortBy: sortKeys[0]?.key ?? null,
    sortDirection: sortKeys[0]?.direction ?? "asc",
    sortKeys,
    setSort,
    filteredFlows,
    isSubmitting,
    editingFlowId,
    flowName,
    setFlowName,
    requestType,
    setRequestType,
    minAmount,
    setMinAmount,
    maxAmount,
    setMaxAmount,
    matchField,
    setMatchField,
    matchValue,
    setMatchValue,
    builderSteps,
    selectedRoleId,
    setSelectedRoleId,
    selectedDepartmentSurrogateId,
    setSelectedDepartmentSurrogateId,
    stepName,
    setStepName,
    stepMemo,
    setStepMemo,
    message,
    setMessage,
    error,
    setError,
    addStepToBuilder,
    removeStepFromBuilder,
    handleEditClick,
    handleCancelEdit,
    handleCsvDownload,
    handleCsvImport,
    handleSubmitFlow,
    handleDisableFlow,
    handleRestoreFlow,
    handlePurgeFlow,
  };
}
