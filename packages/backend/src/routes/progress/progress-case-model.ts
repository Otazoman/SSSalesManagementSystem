import { PROGRESS_STAGE_KEYS, type ProgressStageKey, type ProgressStageStatus } from "./progress.schema";
import type { ProgressRoot } from "./progress.repository";

// 進捗確認の案件(起点ごとの伝票・完了の状態)の内部の型と、組み立てで使う小さな共通処理(案件の組み立て・行の仕上げ・承認で共用)
export interface RawDoc {
  id: string;
  status: string;
  // 担当者(社員番号)。伝票に担当者列が無い工程はnull
  assigneeEmployeeNumber: string | null;
  // 追加要望M-2-a: この伝票自体の完了判定(自動)
  completed: boolean;
}

// PERF-11: 完了の判定まで組み立てた案件(名前・承認の状況・担当はまだ付けていない)
export interface ProgressCase {
  root: ProgressRoot;
  partnerId: string | null;
  title: string | null;
  projectId: string | null;
  stages: Record<ProgressStageKey, RawDoc[]>;
  // 伝票ごとの完了の状態(手動設定を反映済み)。stages と同じ並び
  completion: Record<ProgressStageKey, { completed: boolean; manual: boolean }[]>;
  stageStatuses: Record<ProgressStageKey, ProgressStageStatus>;
  caseState: "COMPLETED" | "IN_PROGRESS";
}

// 部門+ロールの担当は assigneeRef="部門surrogateId:ロールID"
export function splitDeptRole(ref: string): { deptId: string; roleId: string } {
  const index = ref.indexOf(":");
  return index < 0 ? { deptId: ref, roleId: "" } : { deptId: ref.slice(0, index), roleId: ref.slice(index + 1) };
}

export function emptyStages(): Record<ProgressStageKey, RawDoc[]> {
  return Object.fromEntries(PROGRESS_STAGE_KEYS.map((k) => [k, [] as RawDoc[]])) as Record<
    ProgressStageKey,
    RawDoc[]
  >;
}

export function groupBy<T>(items: T[], keyOf: (item: T) => string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  return map;
}

export function applyCompletionOverride(forced: string | undefined, autoCompleted: boolean) {
  return forced ? { completed: forced === "COMPLETED", manual: true } : { completed: autoCompleted, manual: false };
}
