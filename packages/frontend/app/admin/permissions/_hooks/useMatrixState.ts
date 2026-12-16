"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import {
  PermissionRecord,
  RoleRecord,
  ScreenOption,
  STANDARD_ACTIONS,
} from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { swrFetcher } from "../../../_shared/data/swr-provider";
import { reloadSharedAuthAndSettings } from "../../../_shared/data/use-auth-profile-data";
import { useScreenPermissionsData } from "../../../_shared/data/use-screen-permissions-data";
import { masterSwrOptions } from "../../../_shared/hooks/master-swr-options";
import { useMasterLoadErrors } from "../../../_shared/hooks/use-master-load-errors";
import { useCsvDownload } from "../../../_shared/hooks/use-csv-download";
import { useConfirm } from "../../../_shared/hooks/use-confirm";

const PERMISSIONS_KEY = "/api/permissions";
const ROLES_KEY = "/api/roles";

// 権限マトリクスの編集: 開くたびに、ロールの権限を最新で読む(読み直しの応答でチェック状態を初期化する)。
// 保存時は画面のチェック状態を送るため、古い値で上書きしないようにする(swr-presets.ts の注意を参照)。
const ROLE_PERMISSIONS_FRESH_OPTIONS = {
  dedupingInterval: 0,
  revalidateOnMount: true,
};

function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

interface UseMatrixStateProps {
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  loading: boolean;
}

// 読み込みの型を付ける(swrFetcher の戻りは unknown のため。読み込みの中身は swrFetcher と同じ)
function fetchJson<T>(url: string): Promise<T> {
  return swrFetcher(url) as Promise<T>;
}

export function useMatrixState({
  canRead,
  canCreate,
  canUpdate,
  loading,
}: UseMatrixStateProps) {
  const confirm = useConfirm();
  // マスタデータState(権限・ロール・画面一覧は SWR で読む)
  const { mutate } = useSWRConfig();

  // 操作State
  const [selectedRoleIdState, setSelectedRoleId] = useState("");
  const [checkedPermissionIds, setCheckedPermissionIds] = useState<string[]>(
    [],
  );
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // テンプレート用State
  const [copiedTemplatePerms, setCopiedTemplatePerms] = useState<
    string[] | null
  >(null);
  const [copiedRoleName, setCopiedRoleName] = useState("");

  // マスタデータ(権限・ロール)の読み込み(画面を開いた時)
  const gate = !loading && canRead;
  const permissionsRes = useSWR(gate ? PERMISSIONS_KEY : null, fetchJson<PermissionRecord[]>, masterSwrOptions("画面・権限マスタ"));
  const rolesRes = useSWR(gate ? ROLES_KEY : null, fetchJson<RoleRecord[]>, masterSwrOptions("ロールマスタ"));
  const permissions = asList<PermissionRecord>(permissionsRes.data);
  const roles = asList<RoleRecord>(rolesRes.data);
  // 未選択なら、一覧の先頭のロール(admin 以外を優先)。読み込み後に先頭を選ぶ処理は、表示の時に決める
  const defaultRoleId = (roles.find((r) => r.id !== "admin") ?? roles[0])?.id ?? "";
  const selectedRoleId = selectedRoleIdState || defaultRoleId;

  // 画面一覧(失敗時は空。読み終わったことを screensArrived で知らせる)。読み直すたびに新しい配列になる(下の展開の判断のため)
  const { screens: screensData, error: screensError, mutate: mutateScreens } = useScreenPermissionsData<ScreenOption>(gate);
  // 選択肢・一覧のマスタが読めなかった時に、画面上部へ通知するための一覧
  const masterLoadFailures = useMasterLoadErrors([
    { label: "画面・権限マスタ", error: permissionsRes.error, retry: permissionsRes.mutate },
    { label: "ロールマスタ", error: rolesRes.error, retry: rolesRes.mutate },
    { label: "画面一覧", error: screensError, retry: mutateScreens },
  ]);
  const screenOptions = useMemo<ScreenOption[]>(() => screensData ?? [], [screensData]);
  const screensArrived = screensData !== undefined || screensError !== undefined;

  // 標準の権限(画面ごと・操作ごと)が無ければ、権限を変える権限がある時だけ自動で作る。
  // 権限の読み込みが失敗した時は一覧を空として扱う(従来どおり、全標準権限を作る対象になる)。
  // 画面一覧の読み込みが終わってから行い、画面一覧ごとに1回だけ試す(作れなくても繰り返さない)
  // CSV取込の後は、一覧が同じでも判断し直す(従来は取込の後に画面一覧を読み直していたため、展開をやり直していた)
  const [importRevision, setImportRevision] = useState(0);
  const expandedFor = useRef<{ screens: ScreenOption[]; revision: number } | null>(null);
  const permissionsData = permissionsRes.data;
  const permissionsDone = permissionsData !== undefined || permissionsRes.error !== undefined;
  useEffect(() => {
    if (!gate || !canUpdate || !screensArrived || !permissionsDone) return;
    if (expandedFor.current?.screens === screenOptions && expandedFor.current.revision === importRevision) return;
    expandedFor.current = { screens: screenOptions, revision: importRevision };

    const existing = asList<PermissionRecord>(permissionsData);
    const missingBasicItems: PermissionRecord[] = [];
    screenOptions.forEach((screen) => {
      STANDARD_ACTIONS.forEach((act) => {
        const targetId = `${screen.resource}:${act.key}`.toLowerCase();
        const isExist = existing.some((p) => p.id === targetId);

        if (!isExist) {
          missingBasicItems.push({
            id: targetId,
            resource: screen.resource,
            action: act.key,
            name: `${screen.name} [${act.label}]`,
            description: `${screen.name}画面における${act.label}標準権限(自動初期展開)`,
          });
        }
      });
    });

    if (missingBasicItems.length === 0) return;
    void (async () => {
      try {
        await apiFetch("/api/permissions/bulk", {
          method: "POST",
          json: { items: missingBasicItems },
        });
        await mutate(PERMISSIONS_KEY);
      } catch (err) {
        console.error("標準権限の自動展開に失敗しました", err);
      }
    })();
  }, [gate, canUpdate, screensArrived, permissionsDone, permissionsData, screenOptions, importRevision, mutate]);

  // ロール固有の権限(チェック状態の初期値)。ロールを変えた時と開いた時に読み、読み直しの応答でチェック状態を初期化する
  const rolePermissionsKey = gate && selectedRoleId ? `/api/permissions/role/${selectedRoleId}` : null;
  useSWR(rolePermissionsKey, fetchJson<string[]>, {
    ...ROLE_PERMISSIONS_FRESH_OPTIONS,
    onSuccess: (data) => setCheckedPermissionIds(data),
    onError: (err: unknown) => console.error("ロール権限のロードに失敗しました", err),
  });

  // マトリクスの個別チェック変更
  const handleMatrixCheckChange = (permissionId: string) => {
    if (!canUpdate) return;
    setCheckedPermissionIds((prev) =>
      prev.includes(permissionId)
        ? prev.filter((id) => id !== permissionId)
        : [...prev, permissionId],
    );
  };

  // BUG-082: 一括操作は「すべてON」「すべてOFF」を明示して指定する(現在の状態で切り替えない)。
  // 画面のチェック状態を変えるだけで、保存ボタンを押すまで確定しない
  const setPermissionIds = (targetIds: string[], enabled: boolean) => {
    if (!canUpdate || targetIds.length === 0) return;
    if (enabled) {
      setCheckedPermissionIds((prev) => Array.from(new Set([...prev, ...targetIds])));
    } else {
      setCheckedPermissionIds((prev) => prev.filter((id) => !targetIds.includes(id)));
    }
  };

  // 縦一列一括(アクション単位・すべての画面)
  const handleSetColumnPermissions = (actionKey: string, enabled: boolean) => {
    setPermissionIds(
      permissions.filter((p) => p.action === actionKey).map((p) => p.id),
      enabled,
    );
  };

  // 横一行一括(画面単位・すべてのアクション)
  const handleSetRowPermissions = (resourceKey: string, enabled: boolean) => {
    setPermissionIds(
      permissions.filter((p) => p.resource === resourceKey).map((p) => p.id),
      enabled,
    );
  };

  // ロールへのマッピング保存
  const handleSaveRoleMapping = async () => {
    if (!canUpdate) {
      setError("権限マトリクスを保存する権限がありません");
      return;
    }
    setError("");
    setMessage("");
    setIsSaving(true);
    try {
      await apiFetch(`/api/permissions/role/${selectedRoleId}`, {
        method: "PUT",
        json: { permissionIds: checkedPermissionIds },
        defaultErrorMessage: "権限マトリクスの更新に失敗しました",
      });
      // PERF-06: 権限から決まるプロフィール・メニューを取り直すようにする
      reloadSharedAuthAndSettings(mutate);
      // 保存したチェック状態をキャッシュへ入れる(画面の状態はそのまま。保存のあとに読み直す通信はしない)
      if (rolePermissionsKey) void mutate(rolePermissionsKey, [...checkedPermissionIds], { revalidate: false });

      const roleName =
        roles.find((r) => r.id === selectedRoleId)?.name || "対象ロール";
      setMessage(
        `ロール「${roleName}」の権限マトリクスを保存し、認可KVキャッシュを即時更新しました。💾`,
      );
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // テンプレートコピー・ペースト
  const handleCopyAsTemplate = () => {
    if (!canUpdate) return;
    const currentRoleName =
      roles.find((r) => r.id === selectedRoleId)?.name || "選択中ロール";
    setCopiedTemplatePerms([...checkedPermissionIds]);
    setCopiedRoleName(currentRoleName);
    setMessage(
      `ロール「${currentRoleName}」のチェック状態をコピーしました。📋`,
    );
    setError("");
  };

  const handlePasteTemplate = () => {
    if (!canUpdate || !copiedTemplatePerms) return;
    setCheckedPermissionIds([...copiedTemplatePerms]);
    setMessage(
      `保持していた「${copiedRoleName}」のひな型をロードしました。保存するまで変更は確定されません。`,
    );
    setError("");
  };

  // CSVダウンロード
  const { download } = useCsvDownload({
    fileNamePrefix: "role_permissions_export",
    onError: setError,
  });
  const downloadCsv = async () => {
    setError("");
    setMessage("");
    await download("/api/permissions/csv-download");
    setMessage("権限マトリクスCSVをダウンロードしました");
  };

  // CSVインポート（ロール単位で全上書きされるため確認ダイアログを挟む）
  const importCsv = async (file: File) => {
    if (!canCreate) {
      setError("CSVインポートを実行する権限がありません");
      return;
    }
    if (
      !(await confirm(
        "この内容でロールの権限マトリクスを全上書きします。よろしいですか？",
      ))
    ) {
      return;
    }

    setError("");
    setMessage("");
    setIsSaving(true);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const data = await apiFetch<{ message: string }>(
        "/api/permissions/bulk-register",
        { method: "POST", body: formData },
      );
      setMessage(data.message || "CSVインポートが完了しました");
      reloadSharedAuthAndSettings(mutate);
      void mutate(PERMISSIONS_KEY);
      void mutate(ROLES_KEY);
      if (rolePermissionsKey) void mutate(rolePermissionsKey);
      setImportRevision((r) => r + 1);
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  return {
    permissions,
    roles,
    screenOptions,
    masterLoadFailures,
    selectedRoleId,
    checkedPermissionIds,
    message,
    error,
    isSaving,
    copiedRoleName,
    hasCopiedTemplate: !!copiedTemplatePerms,
    setSelectedRoleId,
    handleMatrixCheckChange,
    handleSetColumnPermissions,
    handleSetRowPermissions,
    handleSaveRoleMapping,
    handleCopyAsTemplate,
    handlePasteTemplate,
    downloadCsv,
    importCsv,
    setMessage,
    setError,
  };
}
