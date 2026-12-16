import { useEffect, useState } from "react";
import { useMasterRowById } from "../../../_shared/hooks/use-master-search";
import { USER_BY_IDS_PATH, userEmployeeNumberKey } from "../../../_shared/hooks/use-master-names";
import type { UserListRow } from "../../../_shared/types/master-rows";
import { toUserOption } from "../../../user-option";
import { SalesInvoiceRecord, UserOption, DepartmentMaster } from "../_types";

interface UseSalesInvoiceFormHeaderProps {
  departments: DepartmentMaster[];
}

/**
 * 売上の見出し部分の状態(件名・取引先ID・受注ID・日付・ステータス・伝票区分・元売上・営業担当・入力担当・
 * 備考・プロジェクト・支払条件)。部署の解決(resolveDepartmentId)と、営業担当を変えたときの所属部署の自動セットも
 * ここで行う。
 */
export function useSalesInvoiceFormHeader({ departments }: UseSalesInvoiceFormHeaderProps) {
  const [invoiceTitle, setInvoiceTitle] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [salesOrderId, setSalesOrderId] = useState<string>("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [status, setStatus] = useState<SalesInvoiceRecord["status"]>("DRAFT");
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);
  const [documentType, setDocumentType] = useState<SalesInvoiceRecord["documentType"]>("SALE");
  const [originalInvoiceId, setOriginalInvoiceId] = useState<string>("");
  const [salesPersonEmployeeNumber, setSalesPersonEmployeeNumber] = useState("");
  const [salesPersonDepartment, setSalesPersonDepartment] = useState("");
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");
  const [memo, setMemo] = useState("");
  // 追加要望: プロジェクト。受注からそのまま引き継ぐ。受注に依存しない単独売上は手動選択できる
  const [projectId, setProjectId] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("貴社お支払基準に準拠");

  const resolveDepartmentId = (rawVal: string, user?: UserOption): string => {
    if (!departments || departments.length === 0) return rawVal || "";
    if (rawVal) {
      const matched = departments.find(
        (d) => d.id === rawVal || d.code === rawVal || d.name === rawVal,
      );
      if (matched) return matched.id;
    }
    if (user) {
      const userDeptId =
        user.relations?.[0]?.departmentId ||
        user.relations?.[0]?.department_id ||
        user.departmentId ||
        user.department_id ||
        "";
      const userDeptName = user.departments?.[0] || user.department || "";
      const matchedByUser = departments.find(
        (d) => d.id === userDeptId || d.code === userDeptId || d.name === userDeptName,
      );
      if (matchedByUser) return matchedByUser.id;
    }
    return rawVal || "";
  };

  const handlePartnerChange = (newPartnerId: string) => {
    setPartnerId(newPartnerId);
  };

  /* 担当者変更ハンドラー：兼務・自動セット対応(選んだ担当者の行 row を受け取る。解除は row が null) */
  const handleSalesPersonChange = (selectedEmployeeNumber: string, row?: UserListRow | null) => {
    setSalesPersonEmployeeNumber(selectedEmployeeNumber);
    if (row && row.employeeNumber === selectedEmployeeNumber) {
      setSalesPersonDepartment(resolveDepartmentId("", toUserOption(row, departments)));
    } else {
      setSalesPersonDepartment("");
    }
  };

  // 担当者を1人だけ読む(編集・新規の既定値の担当者)。所属部署が空の時だけ、その担当者の部署を自動セットする
  // (編集で保存済みの部署がある時は、その値を残す)
  const salesPersonRow = useMasterRowById<UserListRow>(
    USER_BY_IDS_PATH,
    salesPersonEmployeeNumber || null,
    userEmployeeNumberKey,
  ).row;
  useEffect(() => {
    if (!salesPersonRow) return;
    const deptId = resolveDepartmentId("", toUserOption(salesPersonRow, departments));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 非同期に読めた担当者の行から部署を補う(外部データとの同期)
    setSalesPersonDepartment((prev) => prev || deptId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 担当者の行が変わった時だけ部署を補う
  }, [salesPersonRow]);

  return {
    invoiceTitle,
    setInvoiceTitle,
    partnerId,
    setPartnerId,
    salesOrderId,
    setSalesOrderId,
    invoiceDate,
    setInvoiceDate,
    status,
    setStatus,
    hasPendingUpdateRequest,
    setHasPendingUpdateRequest,
    documentType,
    setDocumentType,
    originalInvoiceId,
    setOriginalInvoiceId,
    salesPersonEmployeeNumber,
    setSalesPersonEmployeeNumber,
    salesPersonDepartment,
    setSalesPersonDepartment,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    memo,
    setMemo,
    projectId,
    setProjectId,
    paymentTerms,
    setPaymentTerms,
    resolveDepartmentId,
    handlePartnerChange,
    handleSalesPersonChange,
  };
}

export type SalesInvoiceFormHeader = ReturnType<typeof useSalesInvoiceFormHeader>;
