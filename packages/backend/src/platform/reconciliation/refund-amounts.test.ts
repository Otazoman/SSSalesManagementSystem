import { describe, it, expect } from "vitest";
import { BadRequestError } from "../http/http-error";
import {
  assertRefundWithinRefundable,
  parseRefundDate,
  refundableOfAdvance,
  refundableOfOverpayment,
  sumCountedAdjustmentAmount,
} from "./refund-amounts";

function messageOf(fn: () => void): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestError);
    return (err as Error).message;
  }
  throw new Error("エラーが投げられませんでした");
}

describe("parseRefundDate", () => {
  it("日付の文字列を Date にする", () => {
    expect(parseRefundDate("2026-11-30").toISOString()).toBe("2026-11-30T00:00:00.000Z");
  });

  it("日付として読めない時は、返金日が不正のエラーにする", () => {
    expect(messageOf(() => parseRefundDate("not-a-date"))).toBe("返金日が不正です");
  });
});

describe("sumCountedAdjustmentAmount", () => {
  it("承認済み・取消申請中の差額だけを合計する", () => {
    expect(
      sumCountedAdjustmentAmount([
        { approvalStatus: "APPROVED", adjustmentAmount: 100 },
        { approvalStatus: "PENDING_DELETION", adjustmentAmount: 50 },
        { approvalStatus: "PENDING", adjustmentAmount: 30 },
        { approvalStatus: "REMANDED", adjustmentAmount: 20 },
      ]),
    ).toBe(150);
  });

  it("差額が null の行は 0 として数える", () => {
    expect(sumCountedAdjustmentAmount([{ approvalStatus: "APPROVED", adjustmentAmount: null }])).toBe(0);
  });

  it("行が無ければ 0", () => {
    expect(sumCountedAdjustmentAmount([])).toBe(0);
  });
});

describe("refundableOfOverpayment", () => {
  it("消込額から合計を引き、承認申請中の返金を引く", () => {
    // 消込額 1200、合計 -500 → 受け取りすぎ 1700、申請中の返金 300 → 返せる 1400
    expect(refundableOfOverpayment(1200, -500, 300)).toBe(1400);
  });

  it("受け取りすぎが無ければ 0 以下になる(呼び出し側で返金できないと判定する)", () => {
    expect(refundableOfOverpayment(-500, -500, 0)).toBe(0);
  });
});

describe("refundableOfAdvance", () => {
  it("消込額から差額を引き、承認申請中の返金を引く", () => {
    // 消込額 1100(差額 100 を含む)、差額 100、申請中の返金 200 → 返せる 800
    expect(refundableOfAdvance(1100, 100, 200)).toBe(800);
  });

  it("差額が無ければ、消込額から申請中の返金だけを引く", () => {
    expect(refundableOfAdvance(1000, 0, 0)).toBe(1000);
  });
});

describe("assertRefundWithinRefundable", () => {
  it("返せる残り以内なら、エラーにしない", () => {
    expect(() => assertRefundWithinRefundable({ label: "請求[B-1]", amount: 500, refundable: 500 })).not.toThrow();
  });

  it("返せる残りが0円以下なら、残りが無いエラーにする", () => {
    expect(messageOf(() => assertRefundWithinRefundable({ label: "請求[B-1]", amount: 100, refundable: 0 }))).toBe(
      "請求[B-1]には返金できる残りがありません",
    );
  });

  it("返金額が返せる残りを超えたら、超過のエラーにする", () => {
    expect(
      messageOf(() => assertRefundWithinRefundable({ label: "単体入金[CR-1]", amount: 1200, refundable: 1000 })),
    ).toBe("返金額(¥1,200)が、単体入金[CR-1]の返金できる残り(¥1,000)を超えています");
  });
});
