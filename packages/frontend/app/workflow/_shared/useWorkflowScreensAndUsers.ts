import useSWR from "swr";
import { apiFetch, apiFetchShared } from "../../_shared/hooks/use-api-fetch";
import { MASTER_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { APPROVAL_ONLY_REQUEST_TYPES } from "./approval-only-request-types";

export interface WorkflowUserRelation {
  roleId: string;
  departmentSurrogateId?: string | null;
  departmentId?: string | null;
}

export interface WorkflowUserMasterEntry {
  id: string;
  name: string;
  relations?: WorkflowUserRelation[];
}

export interface WorkflowScreenEntry {
  resource: string;
  name: string;
  path?: string;
}

/**
 * targetType+targetIdから、対応する伝票・マスタの画面のパスを解決する(バックエンドの resolveEditPath)。
 * 「修正して再申請」と、プレビューの「伝票を開く」(REQ-016)で使う。
 */
export function editPathUrl(targetType: string, targetId: string): string {
  return `/api/workflow-tasks/edit-path/${encodeURIComponent(targetId)}?targetType=${encodeURIComponent(targetType)}`;
}

/** SWR 用の読み込み関数(editPathUrl の URL を読み、path を返す)。失敗は呼び出し側で null として扱う */
export async function fetchEditPath(url: string): Promise<string | null> {
  const result = await apiFetch<{ path: string | null }>(url);
  return result.path;
}

export async function fetchTargetEditPath(
  targetType: string,
  targetId: string,
): Promise<string | null> {
  try {
    return await fetchEditPath(editPathUrl(targetType, targetId));
  } catch {
    return null;
  }
}

const NO_SCREENS: WorkflowScreenEntry[] = [];
const NO_USERS: WorkflowUserMasterEntry[] = [];

// 画面マスタ・ユーザーマスタは、他の画面と同じ key(URL)で独立して読む(キャッシュを共有する)
function fetchScreens(url: string): Promise<WorkflowScreenEntry[]> {
  return apiFetchShared<WorkflowScreenEntry[]>(url);
}

function fetchUsers(url: string): Promise<WorkflowUserMasterEntry[]> {
  return apiFetch<WorkflowUserMasterEntry[]>(url);
}

/**
 * 申請履歴・承認タスク両画面で共通して必要な「画面マスタ(targetType→日本語名/編集画面パス)」
 * 「ユーザーマスタ(承認候補者の解決用)」の取得と、それを使った変換関数群をまとめた共有hook。
 * 以前はhistories/page.tsxにのみ実装されていたロジックを、tasks画面でも承認フロー進捗
 * (WorkflowTimeline)を表示できるようにする際に共通化した。
 */
export function useWorkflowScreensAndUsers(enabled: boolean) {
  // 画面・ユーザーのマスタ(MASTER の preset・5分)。取得に失敗した時は console に出し、空のまま
  const { data: screenData } = useSWR<WorkflowScreenEntry[]>(
    enabled ? "/api/permissions/screens" : null,
    fetchScreens,
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err) => console.error("マスタデータの同期に失敗しました", err),
    },
  );
  const { data: userData } = useSWR<WorkflowUserMasterEntry[]>(
    enabled ? "/api/users" : null,
    fetchUsers,
    {
      ...MASTER_SWR_OPTIONS,
      onError: (err) => console.error("マスタデータの同期に失敗しました", err),
    },
  );
  const screens = screenData ?? NO_SCREENS;
  const userMaster = userData ?? NO_USERS;

  const getTargetTypeJapanese = (targetType: string) => {
    const matched = screens.find(
      (s) => s.resource.toLowerCase() === targetType.toLowerCase(),
    );
    if (matched) return matched.name;
    // REQ-018: 画面を持たない申請の種類(入金・支払の消込)
    return APPROVAL_ONLY_REQUEST_TYPES.find((t) => t.resource === targetType)?.name ?? targetType;
  };

  // 💡 targetType+targetIdから、対応する編集画面のパスを解決する(差戻し履歴からの
  // 「修正して再提出」ボタンで使う)。画面構成再編フェーズ5: 1つのtargetTypeが複数の画面に
  // 分散しているケース(入出庫/出荷指示・入荷指示)ではDB参照による動的解決が必要なため、
  // バックエンドの一元的な解決API(screens.tsの静的マッピングへのフォールバックも含む)を呼ぶ。
  const resolveTargetTypeEditPath = fetchTargetEditPath;

  const getEligibleApprovers = (
    roleId: string,
    departmentId?: string | null,
    applicantDepartmentId?: string | null,
  ) => {
    // 💡 引数に値があるかないかで、判定基準にする部署IDを明確に切り分ける。
    // departmentIdが明示的に送られてきている場合はそれを最優先し、無い場合は申請者の部署(自部署)を使う
    const targetDeptId = departmentId ? departmentId : applicantDepartmentId;

    const eligibleUsers = userMaster.filter((u) =>
      u.relations?.some((rel) => {
        const matchesRole = rel.roleId === roleId;
        const currentDeptId = rel.departmentSurrogateId || rel.departmentId;
        const matchesDept = targetDeptId
          ? currentDeptId === targetDeptId
          : true;
        return matchesRole && matchesDept;
      }),
    );

    return eligibleUsers.length === 0
      ? "該当者なし"
      : eligibleUsers.map((u) => u.name).join(", ");
  };

  return {
    screens,
    userMaster,
    getTargetTypeJapanese,
    resolveTargetTypeEditPath,
    getEligibleApprovers,
  };
}
