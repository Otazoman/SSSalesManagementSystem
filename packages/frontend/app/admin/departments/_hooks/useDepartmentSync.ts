import { useCallback } from "react";
import useSWR from "swr";
import { DepartmentRecord, FilterStatus } from "../_types";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { MASTER_SWR_OPTIONS } from "../../../_shared/data/swr-presets";

const NO_DEPARTMENTS: DepartmentRecord[] = [];

interface UseDepartmentSyncProps {
  filterStatus: FilterStatus;
  targetDate: string;
  canRead: boolean;
  loadingPermissions: boolean;
}

export function useDepartmentSync({
  filterStatus,
  targetDate,
  canRead,
  loadingPermissions,
}: UseDepartmentSyncProps) {
  // 💡 targetDate が空文字（クリア時）の場合は、本日の日付（sv-SE形式: YYYY-MM-DD）を補完する
  const effectiveDate = targetDate.trim() ? targetDate : new Date().toLocaleDateString("sv-SE");
  const params = new URLSearchParams({
    status: filterStatus,
    targetDate: `${effectiveDate}T00:00:00.000Z`,
  });

  // 部署の一覧(MASTER: 5分キャッシュ。保存・無効化の後は syncMasterData で読み直す)
  const departmentsKey = loadingPermissions || !canRead ? null : `/api/departments?${params.toString()}`;
  const { data, error, mutate } = useSWR<DepartmentRecord[]>(
    departmentsKey,
    (key: string) => swrFetcher(key) as Promise<DepartmentRecord[]>,
    {
      ...MASTER_SWR_OPTIONS,
      // 読み込みの間は前の一覧を保つ(以前の useState 版と同じ)
      keepPreviousData: true,
      onError: (err: unknown) => console.error("部署マスタ同期エラー:", err),
    },
  );
  // 読み込みに失敗した時は空の一覧にする(以前の動作と同じ)
  const departments = error ? NO_DEPARTMENTS : (data ?? NO_DEPARTMENTS);

  const syncMasterData = useCallback(async () => {
    if (!departmentsKey) return;
    await mutate();
  }, [departmentsKey, mutate]);

  return {
    departments,
    syncMasterData,
  };
}
