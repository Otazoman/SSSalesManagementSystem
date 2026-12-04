import { describe, it, expect } from "vitest";
import {
  checkCloseOrder,
  jstMonthStartSec,
  monthOfJstDate,
  nextClosingMonth,
  planReclose,
  previousClosingMonth,
} from "./inventory-cost-closing.months";
import { parseOpeningCostCsv } from "./opening-cost-csv";

// 月の計算・締め直しの計画・締めの順序・CSV の読み取り(DB を使わない)

describe("月の計算", () => {
  it("翌月・前月は年をまたぐ", () => {
    expect(nextClosingMonth("2025-12")).toBe("2026-01");
    expect(nextClosingMonth("2025-03")).toBe("2025-04");
    expect(previousClosingMonth("2026-01")).toBe("2025-12");
    expect(previousClosingMonth("2025-03")).toBe("2025-02");
  });

  it("月の初日 0時(日本時間)の秒。日本時間の +09:00 で計算する", () => {
    expect(jstMonthStartSec("2025-10")).toBe(Date.parse("2025-10-01T00:00:00+09:00") / 1000);
    expect(() => jstMonthStartSec("2025-1")).toThrow();
  });

  it("日付の属する月", () => {
    expect(monthOfJstDate("2025-10-31")).toBe("2025-10");
  });
});

describe("締め直しの計画(planReclose)", () => {
  const closed = ["2025-10", "2025-11", "2025-12"];

  it("締めた月のうち、指定の月以降を古い順に選ぶ。残りが無ければ完了", () => {
    expect(planReclose(closed, "2025-11")).toEqual({ months: ["2025-11", "2025-12"], nextMonth: null, done: true });
  });

  it("上限を超える分は続きとして nextMonth に残す", () => {
    expect(planReclose(closed, "2025-10", 2)).toEqual({ months: ["2025-10", "2025-11"], nextMonth: "2025-12", done: false });
  });
});

describe("締めの順序(checkCloseOrder)", () => {
  it("1件も締めていなければ、今月より前の月ならどの月でも最初にできる", () => {
    expect(checkCloseOrder("2025-01", "2026-12", null)).toEqual({ ok: true });
  });

  it("今月以降は締められない", () => {
    const r = checkCloseOrder("2026-12", "2026-12", null);
    expect(r.ok).toBe(false);
  });

  it("締めた後は、最後に締めた月の翌月だけ締められる", () => {
    expect(checkCloseOrder("2025-11", "2026-12", "2025-10")).toEqual({ ok: true });
    const skip = checkCloseOrder("2025-12", "2026-12", "2025-10");
    expect(skip.ok).toBe(false);
    if (!skip.ok) expect(skip.message).toContain("2025-11");
  });

  it("締め済みの月(以前の月)は締められない", () => {
    expect(checkCloseOrder("2025-10", "2026-12", "2025-10").ok).toBe(false);
    expect(checkCloseOrder("2025-09", "2026-12", "2025-10").ok).toBe(false);
  });
});

describe("期首の単価の CSV(parseOpeningCostCsv)", () => {
  const active = new Set(["ITEM-A", "ITEM-B"]);

  it("見出しと行を読み、単価を数値にする(BOM・空行は無視)", () => {
    const rows = parseOpeningCostCsv("﻿itemId,unitCost\r\nITEM-A,300\r\n\r\nITEM-B,12.5\r\n", active);
    expect(rows).toEqual([
      { itemId: "ITEM-A", unitCost: 300 },
      { itemId: "ITEM-B", unitCost: 12.5 },
    ]);
  });

  it("出力の列(itemName・source・updatedAt)があっても、必要な列だけを読む", () => {
    const rows = parseOpeningCostCsv("itemId,itemName,unitCost,source,updatedAt\nITEM-A,品目A,300,CSV,2026-01-01\n", active);
    expect(rows).toEqual([{ itemId: "ITEM-A", unitCost: 300 }]);
  });

  it("不正な行は行番号つきのエラーにまとめて投げる", () => {
    expect(() => parseOpeningCostCsv("itemId,unitCost\nITEM-A,abc\nITEM-X,1\n", active)).toThrow("2行目: unitCost(単価)は0以上の数値で入力してください\n3行目: 品目コード ITEM-X の品目が無いか、サービス品目です");
  });

  it("ヘッダーの列が無い・データ行が無いなら投げる", () => {
    expect(() => parseOpeningCostCsv("code,price\nITEM-A,1\n", active)).toThrow("itemId・unitCost");
    expect(() => parseOpeningCostCsv("itemId,unitCost\n", active)).toThrow("データ行");
  });
});
