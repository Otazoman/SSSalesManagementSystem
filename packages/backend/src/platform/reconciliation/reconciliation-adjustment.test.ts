import { describe, it, expect } from "vitest";
import { BadRequestError } from "../http/http-error";
import { assertReconciliationAdjustment } from "./reconciliation-adjustment";

function messageOf(fn: () => void): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestError);
    return (err as Error).message;
  }
  throw new Error("エラーが投げられませんでした");
}

const base = { kind: "入金" as const, linked: false, amount: 300, remaining: 1000, pendingAmount: 0, adjustmentAmount: 700 };

describe("assertReconciliationAdjustment", () => {
  it("差額が 未消込額 − 入金額 と一致すれば、エラーにしない", () => {
    expect(() => assertReconciliationAdjustment(base)).not.toThrow();
  });

  it("単体の紐づけでは、差額を指定できない(入金・支払の文言)", () => {
    expect(messageOf(() => assertReconciliationAdjustment({ ...base, linked: true }))).toBe(
      "単体入金の紐づけでは、差額を指定できません",
    );
    expect(messageOf(() => assertReconciliationAdjustment({ ...base, kind: "支払", linked: true }))).toBe(
      "単体支払の紐づけでは、差額を指定できません",
    );
  });

  it("入金額が0円以下の時は、差額を指定できない", () => {
    expect(messageOf(() => assertReconciliationAdjustment({ ...base, amount: 0, adjustmentAmount: 1000 }))).toBe(
      "差額を指定できるのは、入金額が未消込額より少ない時だけです",
    );
  });

  it("入金額が未消込額以上の時は、差額を指定できない(支払の文言)", () => {
    expect(messageOf(() => assertReconciliationAdjustment({ ...base, kind: "支払", amount: 1000, adjustmentAmount: 0 }))).toBe(
      "差額を指定できるのは、支払額が未消込額より少ない時だけです",
    );
  });

  it("差額が 未消込額 − 入金額 と違う時はエラーにする(承認待ちが無い時)", () => {
    expect(messageOf(() => assertReconciliationAdjustment({ ...base, adjustmentAmount: 600 }))).toBe(
      "差額は、未消込額(¥1,000)と入金額の差の ¥700 にしてください",
    );
  });

  it("承認待ちがある時は、差額のメッセージに「承認待ちを除く」を付ける", () => {
    expect(
      messageOf(() => assertReconciliationAdjustment({ ...base, kind: "支払", pendingAmount: 200, adjustmentAmount: 600 })),
    ).toBe("差額は、未消込額(¥1,000、承認待ちを除く)と支払額の差の ¥700 にしてください");
  });
});
