import { useEffect, useState } from "react";
import { useMasterRowById } from "../../../_shared/hooks/use-master-search";
import { USER_BY_IDS_PATH, userEmployeeNumberKey } from "../../../_shared/hooks/use-master-names";
import type { UserListRow } from "../../../_shared/types/master-rows";
import { toUserOption } from "../../../user-option";
import { OrderRecord, UserOption, DepartmentMaster } from "../_types";
import type { TransactionType } from "../../../_shared/transaction-type";

interface UseOrderFormHeaderProps {
  departments: DepartmentMaster[];
}

/**
 * 受注の見出し部分の状態(件名・取引先ID・元の見積・日付・ステータス・営業担当・入力担当・備考・取引条件・
 * 納期・納品場所・支払条件・前受/取引区分)。部署の解決(resolveDepartmentId)と、営業担当を変えたときの
 * 所属部署の自動セットもここで行う。
 */
export function useOrderFormHeader({ departments }: UseOrderFormHeaderProps) {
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
