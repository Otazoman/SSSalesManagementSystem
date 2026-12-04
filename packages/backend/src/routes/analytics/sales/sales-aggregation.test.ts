import { describe, it, expect } from "vitest";
import { jstPeriodUnixRange, shiftYmdByYears } from "./sales-aggregation";

describe("shiftYmdByYears: 前年の同じ期間", () => {
  it("同じ月日を1年ずらす", () => {
    expect(shiftYmdByYears("2026-04-01", -1)).toBe("2025-04-01");
    expect(shiftYmdByYears("2026-06-30", -1)).toBe("2025-06-30");
    expect(shiftYmdByYears("2027-03-31", -1)).toBe("2026-03-31");
  });

  it("うるう日(2/29)を平年にずらすと 2/28 にそろえる", () => {
    expect(shiftYmdByYears("2024-02-29", -1)).toBe("2023-02-28");
    expect(shiftYmdByYears("2028-02-29", -1)).toBe("2027-02-28");
    expect(shiftYmdByYears("2028-02-29", -4)).toBe("2024-02-29");
  });
});

describe("jstPeriodUnixRange: 日本時間の日付の範囲(unix 秒)", () => {
  it("開始は from の日本時間 0 時、終了は to の翌日の日本時間 0 時(含まない)", () => {
    const { start, endExclusive } = jstPeriodUnixRange("2026-05-01", "2026-05-01");
    expect(new Date(start * 1000).toISOString()).toBe("2026-04-30T15:00:00.000Z");
    expect(new Date(endExclusive * 1000).toISOString()).toBe("2026-05-01T15:00:00.000Z");
  });
});
