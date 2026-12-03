import { describe, it, expect } from "vitest";
import { journalDateBounds } from "./journal-source-posted";
import { formatDateByPattern, formatTime } from "../../routes/admin/journal-export/journal-export.service";

// BUG-043 / 19-33 の仕訳の日付: 日時(入金・支払の日時)は日本時間の日付で絞り込み、日付・時刻も日本時間で出す。
// 日本時間 2026-12-03 01:00 = UTC 2026-12-02 16:00(保存される日時はこの UTC の値)
const INSTANT = new Date("2026-12-02T16:00:00Z");

function inRange(instant: Date, query: { startDate?: string; endDate?: string }): boolean {
  const { from, to } = journalDateBounds(query);
  if (from && instant < from) return false;
  if (to && instant >= to) return false;
  return true;
}

describe("未転記の一覧の期間: 日本時間の日付で絞り込む", () => {
  it("日本時間 12-03 01:00 の日時は 12-03 の一覧に入り、12-02 には入らない", () => {
    expect(inRange(INSTANT, { startDate: "2026-12-03", endDate: "2026-12-03" })).toBe(true);
    expect(inRange(INSTANT, { startDate: "2026-12-02", endDate: "2026-12-02" })).toBe(false);
  });

  it("月の境界: 日本時間 12-01 01:00(UTC 11-30 16:00)は 12 月の一覧に入り、11 月には入らない", () => {
    const boundary = new Date("2026-11-30T16:00:00Z");
    expect(inRange(boundary, { startDate: "2026-12-01", endDate: "2026-12-31" })).toBe(true);
    expect(inRange(boundary, { startDate: "2026-11-01", endDate: "2026-11-30" })).toBe(false);
  });

  it("日付だけの値(UTC 0時で入る伝票の日付)は、同じ日本時間の日に入る", () => {
    const formDate = new Date("2026-12-03T00:00:00Z");
    expect(inRange(formDate, { startDate: "2026-12-03", endDate: "2026-12-03" })).toBe(true);
    expect(inRange(formDate, { startDate: "2026-12-04", endDate: "2026-12-04" })).toBe(false);
  });

  it("期間の指定が無ければ、どの日時も入る", () => {
    expect(journalDateBounds({})).toEqual({ from: undefined, to: undefined });
  });
});

describe("仕訳の書き出し: 計上日・時刻は日本時間で出す", () => {
  it("計上日は日本時間の日付(YYYY-MM-DD / MM/DD/YYYY)", () => {
    expect(formatDateByPattern(INSTANT, "YYYY-MM-DD")).toBe("2026-12-03");
    expect(formatDateByPattern(INSTANT, "MM/DD/YYYY")).toBe("12/03/2026");
    expect(formatDateByPattern(INSTANT, "YYYY/MM/DD")).toBe("2026/12/03");
  });

  it("UTC 0時で入る日付は、同じ日付で出る", () => {
    expect(formatDateByPattern(new Date("2026-12-03T00:00:00Z"), "YYYY-MM-DD")).toBe("2026-12-03");
  });

  it("時刻は日本時間(UTC 16:00 は 01:00)で出す", () => {
    expect(formatTime(INSTANT)).toBe("01:00:00");
    expect(formatTime(null)).toBe("");
  });
});
