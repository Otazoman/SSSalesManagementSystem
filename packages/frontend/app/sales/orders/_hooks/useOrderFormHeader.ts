import { useState } from "react";
import { OrderRecord, UserOption, DepartmentMaster } from "../_types";
import type { TransactionType } from "../../../_shared/transaction-type";

interface UseOrderFormHeaderProps {
  departments: DepartmentMaster[];
  userMaster: UserOption[];
}

/**
 * 受注の見出し部分の状態(件名・取引先ID・元の見積・日付・ステータス・営業担当・入力担当・備考・取引条件・
 * 納期・納品場所・支払条件・前受/取引区分)。部署の解決(resolveDepartmentId)と、営業担当を変えたときの
 * 所属部署の自動セットもここで行う。
 */
export function useOrderFormHeader({ departments, userMaster }: UseOrderFormHeaderProps) {
  const [orderTitle, setOrderTitle] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [sourceQuoteId, setSourceQuoteId] = useState<string | null>(null);
  const [orderDate, setOrderDate] = useState("");
  const [status, setStatus] = useState<OrderRecord["status"]>("DRAFT");
  // BUG-158: 承認待ちの変更申請があるか(詳細の応答から。新規の時は false)
  const [hasPendingUpdateRequest, setHasPendingUpdateRequest] = useState(false);
  const [salesPersonEmployeeNumber, setSalesPersonEmployeeNumber] = useState("");
  const [salesPersonDepartment, setSalesPersonDepartment] = useState("");
  // Item7残課題: 営業担当(見積から引き継ぐ)とは別の、実際にこの伝票を入力する担当者
  const [inputPersonEmployeeNumber, setInputPersonEmployeeNumber] = useState("");
  const [memo, setMemo] = useState("");
  const [terms, setTerms] = useState("");
  // 追加要望: プロジェクト。見積からそのまま引き継ぎ、売上計上まで伝播させる
  const [projectId, setProjectId] = useState("");

  const [deliveryDate, setDeliveryDate] = useState("注文確定後、約2週間でお届け");
  const [deliveryPlace, setDeliveryPlace] = useState("貴社指定場所");
  const [paymentTerms, setPaymentTerms] = useState("貴社お支払基準に準拠");

  // Item9: 前受の最小対応(発注のisPaid/paidAtと対称)
  const [isPrepaid, setIsPrepaid] = useState(false);
  // REQ-030 手順5: 取引区分(通常/前受)
  const [transactionType, setTransactionType] = useState<TransactionType>("NORMAL");
  const [prepaidAt, setPrepaidAt] = useState("");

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

  const handleSalesPersonChange = (selectedEmployeeNumber: string) => {
    setSalesPersonEmployeeNumber(selectedEmployeeNumber);
    const user = userMaster.find((u) => u.employeeNumber === selectedEmployeeNumber);

    if (user) {
      const deptId = resolveDepartmentId("", user);
      setSalesPersonDepartment(deptId);
    } else {
      setSalesPersonDepartment("");
    }
  };

  return {
    orderTitle,
    setOrderTitle,
    partnerId,
    setPartnerId,
    sourceQuoteId,
    setSourceQuoteId,
    orderDate,
    setOrderDate,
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
    isPrepaid,
    setIsPrepaid,
    transactionType,
    setTransactionType,
    prepaidAt,
    setPrepaidAt,
    resolveDepartmentId,
    handleSalesPersonChange,
  };
}

export type OrderFormHeader = ReturnType<typeof useOrderFormHeader>;
