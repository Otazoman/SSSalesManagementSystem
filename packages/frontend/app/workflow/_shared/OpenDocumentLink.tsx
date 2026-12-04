import useSWR from "swr";
import { usePermissionContext } from "../../_shared/app/permission-context";
import { DOCUMENT_SWR_OPTIONS } from "../../_shared/data/swr-presets";
import { buildApprovalDocumentHref } from "./document-link";
import { editPathUrl, fetchEditPath } from "./useWorkflowScreensAndUsers";

// REQ-016: 承認のプレビューの右上に出す「伝票を開く」(別タブ)のリンク。
// 参照する権限(read か menu。管理者は全て)が無い画面へのリンクは出さない。
export function OpenDocumentLink({ targetType, targetId }: { targetType: string; targetId: string }) {
  const { user, flatScreens } = usePermissionContext();
  // 取得に失敗した時はリンクを出さない(fetchTargetEditPath と同じく null 扱い)
  const { data: resolvedPath } = useSWR<string | null>(
    user ? editPathUrl(targetType, targetId) : null,
    fetchEditPath,
    DOCUMENT_SWR_OPTIONS,
  );
  const path = resolvedPath ?? null;

  const href = buildApprovalDocumentHref(targetType, path, targetId);
  if (!user || !path || !href) return null;

  const cleanPath = path.replace(/\/$/, "");
  const screen = flatScreens.find((s) => s.path.replace(/\/$/, "") === cleanPath);
  const isAdmin = user.roleId === "admin";
  const canRead =
    isAdmin ||
    (!!screen &&
      (user.permissions.includes(`${screen.resource}:read`) ||
        user.permissions.includes(`${screen.resource}:menu`)));
  if (!canRead) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="ml-auto text-[11px] font-medium text-indigo-800 underline hover:text-indigo-950"
      title="元の伝票の画面を別タブで開く"
    >
      ↗ 伝票を開く
    </a>
  );
}
