import { describe, it, expect } from "vitest";
import { fiscalYearPeriod, monthPeriod, parseFiscalYearStartMonth, presetPeriod } from "./period-presets";

describe("年度・月の期間", () => {
  it("年度の開始月より前の月は、前の年度に入る", () => {
    expect(fiscalYearPeriod("2026-03-15", 4)).toEqual({ from: "2025-04-01", to: "2026-03-31" });
    expect(fiscalYearPeriod("2026-04-01", 4)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(fiscalYearPeriod("2026-12-04", 4, -1)).toEqual({ from: "2025-04-01", to: "2026-03-31" });
  });

  it("開始月が 1 月なら暦年になる", () => {
    expect(fiscalYearPeriod("2026-12-04", 1)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("月の期間は末日を正しく求める(うるう年の2月を含む)", () => {
    expect(monthPeriod("2024-03-10", -1)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(monthPeriod("2026-12-04", 0)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthPeriod("2026-12-04", -1)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("プリセットは日本時間の今日を基準にする", () => {
    // 2026-12-03 15:30 UTC は日本時間では 2026-12-04 の 0 時半
    const now = new Date("2026-12-03T15:30:00Z");
    expect(presetPeriod("thisMonth", 4, now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(presetPeriod("thisFiscalYear", 4, now)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
  });

  it("会社設定の年度の開始月は 1〜12 以外なら 4 月", () => {
    expect(parseFiscalYearStartMonth("10")).toBe(10);
    expect(parseFiscalYearStartMonth(12)).toBe(12);
    expect(parseFiscalYearStartMonth("0")).toBe(4);
    expect(parseFiscalYearStartMonth("13")).toBe(4);
    expect(parseFiscalYearStartMonth(undefined)).toBe(4);
  });
});
