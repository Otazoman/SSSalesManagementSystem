import { useEffect } from "react";
import type { DepartmentMaster, UserOption } from "../_types";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";
import { useMasterRowById } from "../../../_shared/hooks/use-master-search";
import { USER_BY_IDS_PATH, userEmployeeNumberKey } from "../../../_shared/hooks/use-master-names";
import type { UserListRow } from "../../../_shared/types/master-rows";
import { toUserOption } from "../../../user-option";

export function resolveDepartmentId(
  departments: DepartmentMaster[],
  rawVal: string,
  user?: UserOption,
): string {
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
}

// 取引先・購買担当者の選択。取引先を変えたら対象検収の選択はクリアする
export function usePurchaseRecognitionPartnerPerson({
  state,
  departments,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  departments: DepartmentMaster[];
}) {
  const {
    partnerId,
    setPartnerId,
    setReceiptIds,
    purchasePersonEmployeeNumber,
    setPurchasePersonEmployeeNumber,
    setPurchasePersonDepartment,
  } = state;

  const handlePartnerChange = (newPartnerId: string) => {
    // 対象検収は仕入先ごとの記録のため、仕入先を変えたら選択をクリアする
    if (newPartnerId !== partnerId) setReceiptIds([]);
    setPartnerId(newPartnerId);
  };

  // 購買担当者は候補検索で選ぶ(選んだ行 row で所属部署を自動セット。解除は row が null)
  const handlePurchasePersonChange = (selectedEmployeeNumber: string, row?: UserListRow | null) => {
    setPurchasePersonEmployeeNumber(selectedEmployeeNumber);
    setPurchasePersonDepartment(
      row && row.employeeNumber === selectedEmployeeNumber
        ? resolveDepartmentId(departments, "", toUserOption(row, departments))
        : "",
    );
  };

  // 購買担当者を1人だけ読み、所属部署が空の時だけその部署を補う(編集の保存済みの部署は残す・PERF-15)
  const purchasePersonRow = useMasterRowById<UserListRow>(
    USER_BY_IDS_PATH,
    purchasePersonEmployeeNumber || null,
    userEmployeeNumberKey,
  ).row;
  useEffect(() => {
    if (!purchasePersonRow) return;
    const deptId = resolveDepartmentId(departments, "", toUserOption(purchasePersonRow, departments));
    setPurchasePersonDepartment((prev) => prev || deptId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 担当者の行が変わった時だけ部署を補う
  }, [purchasePersonRow]);

  return { handlePartnerChange, handlePurchasePersonChange };
}
