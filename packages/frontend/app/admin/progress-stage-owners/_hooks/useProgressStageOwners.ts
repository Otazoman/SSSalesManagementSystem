"use client";

import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useCsvImport } from "../../../_shared/hooks/use-csv-import";
import { PROGRESS_STAGE_KEYS, ProgressStageKey } from "../../../progress/_types";

export type OwnerType = "" | "USER" | "ROLE" | "DEPT_ROLE";

export interface OwnerSetting {
  type: OwnerType;
  ref: string;
}

interface OwnerRow {
  stageKey: ProgressStageKey;
  assigneeType: "USER" | "ROLE" | "DEPT_ROLE";
  assigneeRef: string; // DEPT_ROLE は "部門surrogateId:ロールID"
}

export interface DepartmentOption {
  surrogateId: string;
  id: string;
  name: string;
}

// 部門+ロールは1つのassigneeRef("部門surrogateId:ロールID")で保存する
export function splitDeptRole(ref: string): { deptId: string; roleId: string } {
  const index = ref.indexOf(":");
  return index < 0 ? { deptId: ref, roleId: "" } : { deptId: ref.slice(0, index), roleId: ref.slice(index + 1) };
}

export interface EmployeeOption {
  employeeNumber: string;
  name: string;
}

export interface RoleOption {
  id: string;
  name: string;
}

const OWNERS_KEY = "/api/progress/stage-owners";
const USERS_KEY = "/api/users";
const ROLES_KEY = "/api/roles";
const DEPARTMENTS_KEY = "/api/departments?filter=active_and_future";

// 編集画面: 開くたびに最新を読む(読み直しの応答で工程ごとの設定を初期化する)。
// 保存時は全工程の設定を送るため、古い値で上書きしないようにする(swr-presets.ts の注意を参照)。
const OWNERS_FRESH_OPTIONS = {
  dedupingInterval: 0,
  revalidateOnMount: true,
};

const emptySettings = () =>
  Object.fromEntries(PROGRESS_STAGE_KEYS.map((k) => [k, { type: "", ref: "" }])) as Record<ProgressStageKey, OwnerSetting>;

function toSettings(owners: OwnerRow[]): Record<ProgressStageKey, OwnerSetting> {
  const next = emptySettings();
  for (const o of owners) next[o.stageKey] = { type: o.assigneeType, ref: o.assigneeRef };
  return next;
}

// 進捗確認の「工程ごとの既定担当(誰が何をするか)」の設定。個人(社員マスタ)またはロールを工程ごとに指定する
// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useProgressStageOwners(enabled: boolean) {
  const [settings, setSettings] = useState<Record<ProgressStageKey, OwnerSetting>>(emptySettings());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { mutate } = useSWRConfig();

  const onLoadError = (err: unknown) => setError(err instanceof Error ? err.message : "設定の取得に失敗しました");

  // 読み込みの応答で、編集中の工程ごとの設定(settings)を初期化する
  const ownersRes = useSWR(enabled ? OWNERS_KEY : null, fetchJson<OwnerRow[]>, {
    ...OWNERS_FRESH_OPTIONS,
    onSuccess: (owners) => setSettings(toSettings(owners)),
    onError: onLoadError,
  });
  // 選択肢のマスタは、失敗時に画面上部の通知(masterLoadFailures)で知らせる(エラー欄には出さない)
  const usersRes = useSWR(enabled ? USERS_KEY : null, fetchJson<(EmployeeOption & { isActive?: boolean })[]>, masterSwrOptions("ユーザーマスタ"));
  const rolesRes = useSWR(enabled ? ROLES_KEY : null, fetchJson<RoleOption[]>, masterSwrOptions("ロールマスタ"));
  const departmentsRes = useSWR(enabled ? DEPARTMENTS_KEY : null, fetchJson<DepartmentOption[]>, masterSwrOptions("部署マスタ"));
  const masterLoadFailures = useMasterLoadErrors([
    { label: "ユーザーマスタ", error: usersRes.error, retry: usersRes.mutate },
    { label: "ロールマスタ", error: rolesRes.error, retry: rolesRes.mutate },
    { label: "部署マスタ", error: departmentsRes.error, retry: departmentsRes.mutate },
  ]);

  const employees = (usersRes.data ?? [])
    .filter((u) => u.isActive !== false && !!u.employeeNumber)
    .sort((a, b) => a.employeeNumber.localeCompare(b.employeeNumber));
  const roles = rolesRes.data ?? [];
  const departments = Array.isArray(departmentsRes.data) ? departmentsRes.data : [];
  const loading = !enabled || ownersRes.isValidating || usersRes.isValidating || rolesRes.isValidating || departmentsRes.isValidating;

  // CSV取込後に、保存済みの担当設定だけを取得し直して画面に反映する(読み込みの応答で settings を初期化する)
  const reloadOwners = async () => {
    await mutate(OWNERS_KEY);
  };

  // CSV出力(全工程。そのまま編集して再取込できる)と取込。不正行の一覧は複数行のため、通常のエラーとは別に保持する
  const { download, downloading } = useCsvDownload({ fileNamePrefix: "progress_stage_owners", onError: setError });
  const handleDownloadCsv = () => download("/api/progress/stage-owners/csv-download");
  const [importError, setImportError] = useState("");
  const { importCsv, importing } = useCsvImport({
    onSuccess: reloadOwners,
    onMessage: setMessage,
    onError: setImportError,
  });
  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError("");
    setError("");
    setMessage("");
    await importCsv("/api/progress/stage-owners/bulk-register", e);
  };

  const change = (stageKey: ProgressStageKey, patch: Partial<OwnerSetting>) => {
    setSettings((prev) => {
      const current = prev[stageKey];
      // 種別を変えたら、前の種別の指定値は無効になるためクリアする
      const next = patch.type !== undefined && patch.type !== current.type ? { type: patch.type, ref: "" } : { ...current, ...patch };
      return { ...prev, [stageKey]: next };
    });
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const owners = PROGRESS_STAGE_KEYS.filter((k) => settings[k].type && settings[k].ref).map((k) => ({
        stageKey: k,
        assigneeType: settings[k].type,
        assigneeRef: settings[k].ref,
      }));
      const incomplete = PROGRESS_STAGE_KEYS.filter((k) => settings[k].type && !settings[k].ref);
      if (incomplete.length > 0) {
        setError("種別を選んだ工程は、担当者・ロール・部署+ロールのいずれかも選択してください");
        return;
      }
      await apiFetch("/api/progress/stage-owners", {
        method: "PUT",
        json: { owners },
        defaultErrorMessage: "保存に失敗しました",
      });
      // 保存した内容をキャッシュへ入れる(画面の編集内容はそのまま。保存のあとに読み直す通信はしない)
      void mutate(OWNERS_KEY, owners as OwnerRow[], { revalidate: false });
      setMessage("工程ごとの既定担当を保存しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setSaving(false);
    }
  };

  return {
    settings,
    employees,
    roles,
    departments,
    masterLoadFailures,
    loading,
    saving,
    error,
    message,
    change,
    save,
    downloading,
    handleDownloadCsv,
    importing,
    importError,
    clearImportError: () => setImportError(""),
    handleImportCsv,
  };
}
