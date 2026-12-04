import { BadRequestError } from "../http/http-error";

/**
 * REQ-030 手順4a/4b: 差額(入金の不足・支払の不足を消込に含める分)の入力チェック。
 * 販売の入金消込(kind = "入金")と購買の支払消込(kind = "支払")で同じ判定。
 * linked: 単体入金・単体支払の紐づけから呼ぶ時は true(差額は指定できない)
 */
export function assertReconciliationAdjustment(params: {
  kind: "入金" | "支払";
  linked: boolean;
  amount: number;
  remaining: number;
  pendingAmount: number;
  adjustmentAmount: number;
}): void {
  const { kind, linked, amount, remaining, pendingAmount, adjustmentAmount } = params;
  if (linked) throw new BadRequestError(`単体${kind}の紐づけでは、差額を指定できません`);
  if (amount <= 0 || amount >= remaining) {
    throw new BadRequestError(`差額を指定できるのは、${kind}額が未消込額より少ない時だけです`);
  }
  if (adjustmentAmount !== remaining - amount) {
    throw new BadRequestError(
      `差額は、未消込額(¥${remaining.toLocaleString()}${pendingAmount > 0 ? "、承認待ちを除く" : ""})と${kind}額の差の ¥${(remaining - amount).toLocaleString()} にしてください`,
    );
  }
}
