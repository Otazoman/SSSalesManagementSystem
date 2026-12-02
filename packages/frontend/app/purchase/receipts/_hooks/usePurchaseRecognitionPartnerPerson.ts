import type { DepartmentMaster, UserOption } from "../_types";
import type { usePurchaseRecognitionFormState } from "./usePurchaseRecognitionFormState";

// 担当者の所属部署の候補を、部署マスタ・担当者の所属から決める(保存された値が無い時の既定値にも使う)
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
  userMaster,
}: {
  state: ReturnType<typeof usePurchaseRecognitionFormState>;
  departments: DepartmentMaster[];
  userMaster: UserOption[];
}) {
  const {
    partnerId,
    setPartnerId,
    setReceiptIds,
    setPurchasePersonEmployeeNumber,
    setPurchasePersonDepartment,
  } = state;

  const handlePartnerChange = (newPartnerId: string) => {
    // 対象検収は仕入先ごとの記録のため、仕入先を変えたら選択をクリアする
    if (newPartnerId !== partnerId) setReceiptIds([]);
    setPartnerId(newPartnerId);
  };

  const handlePurchasePersonChange = (selectedEmployeeNumber: string) => {
    setPurchasePersonEmployeeNumber(selectedEmployeeNumber);
    const user = userMaster.find((u) => u.employeeNumber === selectedEmployeeNumber);
    setPurchasePersonDepartment(user ? resolveDepartmentId(departments, "", user) : "");
  };

  return { handlePartnerChange, handlePurchasePersonChange };
}
