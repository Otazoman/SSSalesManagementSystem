import type { StructureRecord } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { ConfirmFn } from "../../../_shared/hooks/use-confirm";
import { formatToInputDate } from "./bom-date";
import type { BomPageState } from "./useBomPageState";
import type { BomForm } from "./useBomForm";
import { pickEditRequestType } from "../../_shared/use-request-status";

interface UseBomActionsProps {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  isItemStructureWfEnabled: boolean;
  page: BomPageState;
  form: BomForm;
  confirm: ConfirmFn;
  loadLookups: () => Promise<void>;
  syncStructures: () => Promise<void>;
}

// 品目構成の登録・削除・無効化(承認機能が有効な時は承認申請を経由する)
export function useBomActions({
  canCreate,
  canUpdate,
  canDelete,
  isItemStructureWfEnabled,
  page,
  form,
  confirm,
  loadLookups,
  syncStructures,
}: UseBomActionsProps) {
  const { isSubmitting, setIsSubmitting, setMessage, setError } = page;
  const {
    applicantDepartmentSurrogateId,
    setShowForm,
    editingId,
    editingRecord,
    parentItemId,
    childItemId,
    quantityRequired,
    revision,
    validFrom,
    validTo,
    memo,
    status,
    handleClearForm,
  } = form;

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (
      (editingId && !canUpdate) ||
      (!editingId && !canCreate) ||
      isSubmitting
    ) {
      setError("この操作をする権限がありません");
      return;
    }

    setError("");
    setMessage("");
    if (parentItemId === childItemId) {
      setError("エラー: 親品番と子部品に同一の品目は指定できません");
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        parentItemId,
        childItemId,
        quantityRequired: Number(quantityRequired),
        revision,
        validFrom,
        validTo,
        memo: memo || null,
      };

      if (isItemStructureWfEnabled) {
        // 承認機能有効時は、まずマスタ本体へ「仮登録(temporary)」状態として
        // 先行して直接書き込み・更新を行う(取引先・単位等と同じ二段階方式)。
        // 変更申請時は変更後の値を本体に書き込んではいけないため、既存レコード
        // (editingRecord)の値をそのまま使い、statusだけをtemporary(ロック)にして送信する。
        // 仮登録のまま一度も承認されていない既存行は REGISTER として申請し直す(編集値を本体へ書き込む)
        const requestType: "UPDATE" | "REGISTER" = editingId
          ? await pickEditRequestType(
            editingRecord?.status ?? "",
            `/api/workflow-tasks/request-status/${encodeURIComponent(editingId)}?targetType=master_structures`,
          )
          : "REGISTER";
        const preSavePayload =
          requestType === "UPDATE" && editingId && editingRecord
            ? {
                parentItemId: editingRecord.parentItemId,
                childItemId: editingRecord.childItemId,
                revision: editingRecord.revision,
                quantityRequired: editingRecord.quantityRequired,
                validFrom: formatToInputDate(editingRecord.validFrom),
                validTo: editingRecord.validTo
                  ? formatToInputDate(editingRecord.validTo)
                  : null,
                memo: editingRecord.memo,
                status: "temporary" as const,
              }
            : { ...payload, status: "temporary" as const };

        // 品目構成のIDはサーバー側で自動採番されるため(他マスタのようにユーザー入力の
        // codeを事前に確定できない)、仮登録レスポンスのidを承認申請のtargetIdとして使う。
        const preSaveResult = await apiFetch<{ id: string }>(
          "/api/item-structures/register",
          {
            method: "POST",
            json: preSavePayload,
            defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
          },
        );
        const targetId = editingId || preSaveResult.id;

        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_structures",
            targetId,
            requestType,
            payload: {
              ...payload,
              status: requestType === "UPDATE" ? status : "active",
              // 既存行の申請: 承認・差戻し時に元の状態へ戻すため、申請前(読込時)の状態を残す
              ...(editingId ? { previousStatus: editingRecord?.status ?? null } : {}),
            },
            applicantDepartmentSurrogateId,
            comment: requestType === "UPDATE"
              ? `品目構成[${targetId}] 情報変更申請`
              : `品目構成 新規登録申請`,
          },
          defaultErrorMessage: "承認の申請に失敗しました",
        });

        setMessage(
          requestType === "UPDATE"
            ? "品目構成の変更承認をワークフローへ申請しました(承認待ちロック)"
            : "品目構成を仮登録し、承認を申請しました(承認待ち)",
        );
      } else {
        await apiFetch("/api/item-structures/register", {
          method: "POST",
          json: editingId ? { ...payload, status } : payload,
          defaultErrorMessage: "登録に失敗しました",
        });
        setMessage(`リビジョン [${revision}] の品目構成(BOM)を保存しました`);
      }

      setShowForm(false);
      handleClearForm();
      void loadLookups();
      void syncStructures();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteLink = async (id: string) => {
    if (!canDelete || isSubmitting) return;
    if (!(await confirm("この品目構成マスタの割り当て関係を削除しますか？"))) return;
    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      await apiFetch(`/api/item-structures/${id}`, {
        method: "DELETE",
        defaultErrorMessage: "削除に失敗しました",
      });
      setMessage("構成マスタの割り当て関係を解除しました");
      if (editingId === id) handleClearForm();
      void loadLookups();
      void syncStructures();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // 無効化。取引先・単位等と同じく、承認機能有効時は直接無効化せず承認申請を経由する。
  const handleSuspend = async (s: StructureRecord) => {
    // TSK-020: 無効化のボタンと同じ条件(承認機能が有効な時は本体の書き込みと削除の両方の権限、無効な時は削除の権限)
    if (!(canDelete && (!isItemStructureWfEnabled || canCreate)) || isSubmitting) return;
    if (
      !(await confirm(
        `品目構成 [${s.parentItemId} → ${s.childItemId} / REV ${s.revision}] を無効化しますか？`,
      ))
    )
      return;

    setError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      const currentPayload = {
        parentItemId: s.parentItemId,
        childItemId: s.childItemId,
        revision: s.revision,
        quantityRequired: s.quantityRequired,
        validFrom: formatToInputDate(s.validFrom),
        validTo: s.validTo ? formatToInputDate(s.validTo) : null,
        memo: s.memo,
      };

      if (isItemStructureWfEnabled) {
        await apiFetch("/api/item-structures/register", {
          method: "POST",
          json: { ...currentPayload, status: "temporary" },
          defaultErrorMessage: "マスタ本体への一時保存(仮登録)に失敗しました",
        });

        await apiFetch("/api/approvals/request-update", {
          method: "POST",
          json: {
            targetType: "master_structures",
            targetId: s.id,
            requestType: "UPDATE",
            payload: { ...currentPayload, status: "suspended", previousStatus: s.status },
            applicantDepartmentSurrogateId,
            comment: `品目構成[${s.id}] 無効化申請`,
          },
          defaultErrorMessage: "無効化の申請に失敗しました",
        });

        setMessage("品目構成の無効化をワークフローへ申請しました(承認待ちロック)");
      } else {
        await apiFetch(`/api/item-structures/${s.id}/suspend`, {
          method: "POST",
          defaultErrorMessage: "無効化に失敗しました",
        });
        setMessage("品目構成を無効化しました");
      }

      if (editingId === s.id) handleClearForm();
      void loadLookups();
      void syncStructures();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return { handleSubmit, handleDeleteLink, handleSuspend };
}
