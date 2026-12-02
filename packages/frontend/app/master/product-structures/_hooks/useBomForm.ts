import { useState, useEffect, useCallback } from "react";
import { StructureRecord } from "../_types";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import type { ApplicantDepartmentOption } from "../../../types";
import { formatToInputDate } from "./bom-date";
import type { BomPageState } from "./useBomPageState";

interface UseBomFormProps {
  isItemStructureWfEnabled: boolean;
  departments: ApplicantDepartmentOption[];
  page: BomPageState;
}

// 登録・編集フォームの state と、そのフォームに関わる effect(申請部門の補完・承認機能の切替・申請状態の取得)
export function useBomForm({ isItemStructureWfEnabled, departments, page }: UseBomFormProps) {
  const { setFilterStatus, setTreeTargetParentId, setTreeTargetRevision } = page;

  // 追加要望F: 複数部門所属時の申請部門選択(初期値は所属部門の先頭=従来の暗黙動作と同じ)。
  // departmentsはusePagePermissions()から非同期に取得されるため、useState初期値だけでは
  // 反映されない場合がある。ロード完了後にuseEffectで未選択(null)の場合のみ先頭部門を
  // 補完する(ユーザーが既に選択した値は上書きしない)。
  const [applicantDepartmentSurrogateId, setApplicantDepartmentSurrogateId] =
    useState<string | null>(null);
  useEffect(() => {
    if (applicantDepartmentSurrogateId === null && departments.length > 0) {
      setApplicantDepartmentSurrogateId(departments[0].surrogateId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departments]);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<StructureRecord | null>(
    null,
  );
  const [parentItemId, setParentItemId] = useState("");
  const [childItemId, setChildItemId] = useState("");
  const [quantityRequired, setQuantityRequired] = useState<number>(1);
  const [revision, setRevision] = useState("1.0");
  const [validFrom, setValidFrom] = useState("");
  const [validTo, setValidTo] = useState("");
  const [memo, setMemo] = useState("");
  const [status, setStatus] = useState<string>(
    isItemStructureWfEnabled ? "temporary" : "active",
  );
  const [wfStatus, setWfStatus] = useState<string | null>(null);

  // ワークフロー有効フラグを監視して、Stateの初期値を安全に合わせる(他マスタと同じパターン)
  useEffect(() => {
    if (isItemStructureWfEnabled === true) {
      setFilterStatus("temporary");
      setStatus("temporary");
    }
  }, [isItemStructureWfEnabled, setFilterStatus]);

  // 💡 取引先マスタ等と同じロック機構: 編集中の構成が承認ワークフロー審査中(PENDING)なら、
  // フォームを完全ロックする(上書き・再編集防止)
  const isStructureCurrentlyLocked =
    !!editingId &&
    isItemStructureWfEnabled &&
    status === "temporary" &&
    wfStatus === "PENDING";

  useEffect(() => {
    if (!editingId || !isItemStructureWfEnabled) {
      setWfStatus(null);
      return;
    }
    const fetchWfStatus = async () => {
      try {
        const data = await apiFetch<{ status: string }>(
          `/api/workflow-tasks/request-status/${editingId}?targetType=master_structures`,
        );
        setWfStatus(data.status);
      } catch (err) {
        console.error("最新の申請状態の取得に失敗しました", err);
      }
    };
    void fetchWfStatus();
  }, [editingId, isItemStructureWfEnabled, status]);

  const handleClearForm = useCallback(() => {
    setEditingId(null);
    setEditingRecord(null);
    setParentItemId("");
    setChildItemId("");
    setQuantityRequired(1);
    setRevision("1.0");
    setValidFrom("");
    setValidTo("");
    setMemo("");
    setStatus(isItemStructureWfEnabled ? "temporary" : "active");
    setWfStatus(null);
  }, [isItemStructureWfEnabled]);

  const handleSelectEdit = useCallback((s: StructureRecord) => {
    setEditingId(s.id);
    setEditingRecord(s);
    setParentItemId(s.parentItemId);
    setChildItemId(s.childItemId);
    setQuantityRequired(s.quantityRequired);
    setRevision(s.revision);
    setValidFrom(formatToInputDate(s.validFrom));
    setValidTo(s.validTo ? formatToInputDate(s.validTo) : "");
    setMemo(s.memo || "");
    setStatus(s.status || "active");
    setShowForm(true);

    // 💡 テーブルで選択した親品番と「該当リビジョン(s.revision)」をツリービューアーへダイレクトにセット
    setTreeTargetParentId(s.parentItemId);
    setTreeTargetRevision(s.revision);
  }, [setTreeTargetParentId, setTreeTargetRevision]);

  return {
    applicantDepartmentSurrogateId,
    setApplicantDepartmentSurrogateId,
    showForm,
    setShowForm,
    editingId,
    editingRecord,
    isStructureCurrentlyLocked,
    parentItemId,
    setParentItemId,
    childItemId,
    setChildItemId,
    quantityRequired,
    setQuantityRequired,
    revision,
    setRevision,
    validFrom,
    setValidFrom,
    validTo,
    setValidTo,
    memo,
    setMemo,
    status,
    setStatus,
    handleClearForm,
    handleSelectEdit,
  };
}

export type BomForm = ReturnType<typeof useBomForm>;
