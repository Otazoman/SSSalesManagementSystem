import { useState } from "react";
import { QuoteRecord, UserOption, DepartmentMaster } from "../_types";

interface UseQuoteFormHeaderProps {
  departments: DepartmentMaster[];
  userMaster: UserOption[];
}

/**
 * 見積の見出し部分の状態(件名・得意先ID・日付・ステータス・営業担当・入力担当・備考・取引条件・納期・支払条件)。
 * 部署の解決(resolveDepartmentId)と、営業担当を変えたときの所属部署の自動セットもここで行う。
 */
export function useQuoteFormHeader({ departments, userMaster }: UseQuoteFormHeaderProps) {
  const [quoteTitle, setQuoteTitle] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [quoteDate, setQuoteDate] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [status, setStatus] = useState<QuoteRecord["status"]>("DRAFT");
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規・複写・改定の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);
  const [salesPersonEmployeeNumber, setSalesPersonEmployeeNumber] = useState("");
  const [salesPersonDepartment, setSalesPersonDepartment] = useState("");
  // Item7残課題(見積へも展開): 営業担当とは別の、実際にこの伝票を入力する担当者
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");
  const [memo, setMemo] = useState("");
  const [terms, setTerms] = useState("");
  // 追加要望: プロジェクト。受注作成時にそのまま引き継ぐ
  const [projectId, setProjectId] = useState("");

  const [deliveryDate, setDeliveryDate] = useState(
    "注文確定後、約2週間でお届け",
  );
  const [deliveryPlace, setDeliveryPlace] = useState("貴社指定場所");
  const [paymentTerms, setPaymentTerms] = useState("貴社お支払基準に準拠");

  // どのような形式の部署情報からでもサロゲートID(dept.id)を特定する関数
  const resolveDepartmentId = (rawVal: string, user?: UserOption): string => {
    if (!departments || departments.length === 0) return rawVal || "";

    // 1. 保存値や引数が直接サロゲートID、またはコード/名称に一致するか確認
    if (rawVal) {
      const matched = departments.find(
        (d) =>
          d.id === rawVal || d.code === rawVal || d.name === rawVal,
      );
      if (matched) return matched.id;
    }

    // 2. ユーザー情報(user)からの逆引き
    if (user) {
      const userDeptId =
        user.relations?.[0]?.departmentId ||
        user.relations?.[0]?.department_id ||
        user.departmentId ||
        user.department_id ||
        "";
      const userDeptName = user.departments?.[0] || user.department || "";

      const matchedByUser = departments.find(
        (d) =>
          d.id === userDeptId ||
          d.code === userDeptId ||
          d.name === userDeptName,
      );
      if (matchedByUser) return matchedByUser.id;
    }

    return rawVal || "";
  };

  /* 担当者変更ハンドラー：兼務・自動セット対応 */
  const handleSalesPersonChange = (selectedEmployeeNumber: string) => {
    setSalesPersonEmployeeNumber(selectedEmployeeNumber);
    const user = userMaster.find(
      (u) => u.employeeNumber === selectedEmployeeNumber,
    );

    if (user) {
      // 共通ヘルパー関数でユーザー情報からサロゲートIDを抽出
      const deptId = resolveDepartmentId("", user);
      setSalesPersonDepartment(deptId);
    } else {
      setSalesPersonDepartment("");
    }
  };

  return {
    quoteTitle,
    setQuoteTitle,
    customerId,
    setCustomerId,
    quoteDate,
    setQuoteDate,
    validUntil,
    setValidUntil,
    status,
    setStatus,
    hasPendingUpdateRequest,
    setHasPendingUpdateRequest,
    salesPersonEmployeeNumber,
    setSalesPersonEmployeeNumber,
    salesPersonDepartment,
    setSalesPersonDepartment,
    inputPersonEmployeeNumber,
    setInputPersonEmployeeNumber,
    memo,
    setMemo,
    terms,
    setTerms,
    projectId,
    setProjectId,
    deliveryDate,
    setDeliveryDate,
    deliveryPlace,
    setDeliveryPlace,
    paymentTerms,
    setPaymentTerms,
    resolveDepartmentId,
    handleSalesPersonChange,
  };
}

export type QuoteFormHeader = ReturnType<typeof useQuoteFormHeader>;
