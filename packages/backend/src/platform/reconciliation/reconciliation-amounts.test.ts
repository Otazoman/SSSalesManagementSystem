import { describe, it, expect } from "vitest";
import {
  remainingUnreconciledAmount,
  reconciledAmountAfterCancel,
  reconciledAmountAfterRecord,
  splitByRemaining,
} from "./reconciliation-amounts";

describe("remainingUnreconciledAmount", () => {
  it("合計から消込済みと承認申請中を引いた残りを返す", () => {
    expect(remainingUnreconciledAmount(1000, 300, 200)).toBe(500);
  });

  it("承認申請中が無ければ、合計から消込済みを引く", () => {
    expect(remainingUnreconciledAmount(1000, 0, 0)).toBe(1000);
  });

  it("消込済みが合計を超えていても、残りは0円にする(マイナスにしない)", () => {
    expect(remainingUnreconciledAmount(1000, 1200, 0)).toBe(0);
    expect(remainingUnreconciledAmount(1000, 800, 300)).toBe(0);
  });

  it("合計がマイナスの時も、残りは0円にする", () => {
    expect(remainingUnreconciledAmount(-500, 0, 0)).toBe(0);
  });
});

describe("splitByRemaining", () => {
  it("未消込額の中に収まる時は、全部を消込に入れる", () => {
    expect(splitByRemaining(300, 500)).toEqual({ reconcileAmount: 300, excessAmount: 0 });
  });

  it("未消込額ちょうどの時は、全部を消込に入れる", () => {
    expect(splitByRemaining(500, 500)).toEqual({ reconcileAmount: 500, excessAmount: 0 });
  });

  it("未消込額を超える分は超過として分ける", () => {
    expect(splitByRemaining(800, 500)).toEqual({ reconcileAmount: 500, excessAmount: 300 });
  });

  it("未消込額が0円の時は、全部が超過になる", () => {
    expect(splitByRemaining(100, 0)).toEqual({ reconcileAmount: 0, excessAmount: 100 });
  });

  it("0円の記録は、消込も超過も0円になる", () => {
    expect(splitByRemaining(0, 0)).toEqual({ reconcileAmount: 0, excessAmount: 0 });
  });
});

describe("reconciledAmountAfterRecord", () => {
  it("現在の消込額に、消込に入れた額と差額を足す", () => {
    expect(reconciledAmountAfterRecord(300, 200, 50)).toBe(550);
  });

  it("差額が無ければ、消込に入れた額だけを足す", () => {
    expect(reconciledAmountAfterRecord(0, 1000, 0)).toBe(1000);
  });
});

describe("reconciledAmountAfterCancel", () => {
  it("取り消す額と差額を引く", () => {
    expect(reconciledAmountAfterCancel(1000, 300, 50)).toBe(650);
  });

  it("合計がマイナスの時は、0円で切らずにマイナスのまま返す", () => {
    expect(reconciledAmountAfterCancel(-200, 300, 0)).toBe(-500);
  });
});
