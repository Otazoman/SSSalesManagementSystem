import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { dueDateSql, type ClosingRule } from "./due-date.sql";

// 支払期日の計算(dueDateSql)を、実際の SQL(D1 = SQLite)で確かめる。入力は 1 行ずつ与え、結果を順に比べる
interface Case {
  base: string;
  closing: number | null;
  offset: number | null;
  payDay: number | null;
}

// SQL の値の書き方(テストの入力は固定値だけ)
function lit(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value}'`;
}

async function dueDates(
  cases: Case[],
  asOf = "2026-12-04",
  rule: ClosingRule = "closing-day",
): Promise<Array<{ due: string | null; overdue: number | null }>> {
  const input = cases
    .map(
      (c, i) =>
        `SELECT ${i} AS n, ${lit(c.base)} AS base_date, ${lit(c.closing)} AS closing_day, ` +
        `${lit(c.offset)} AS payment_month_offset, ${lit(c.payDay)} AS payment_day`,
    )
    .join(" UNION ALL ");
  const sql = `SELECT due_date, overdue_days FROM (${dueDateSql(input, rule)}) ORDER BY n`;
  const result = await env.DB.prepare(sql).bind(asOf).all<{ due_date: string | null; overdue_days: number | null }>();
  return (result.results ?? []).map((r) => ({ due: r.due_date, overdue: r.overdue_days }));
}

async function due(c: Case, asOf?: string, rule?: ClosingRule): Promise<string | null> {
  const [r] = await dueDates([c], asOf, rule);
  return r.due;
}

describe("支払期日(dueDateSql)", () => {
  it("締め日より前の基準日は、その月が締め月。締め日当日も同じ月(締め日の境界)", async () => {
    // 締め 20 日・翌月 10 日払い
    expect(await due({ base: "2026-12-10", closing: 20, offset: 1, payDay: 10 })).toBe("2027-01-10");
    expect(await due({ base: "2026-12-20", closing: 20, offset: 1, payDay: 10 })).toBe("2027-01-10");
  });

  it("締め日の翌日からは翌月が締め月(基準日の日 > 締め日)", async () => {
    // 12/21 は 12 月締めに入らず、1 月締め → 2 月 10 日払い
    expect(await due({ base: "2026-12-21", closing: 20, offset: 1, payDay: 10 })).toBe("2027-02-10");
    expect(await due({ base: "2026-12-25", closing: 20, offset: 1, payDay: 10 })).toBe("2027-02-10");
  });

  it("支払月の 0 か月後は、締め月と同じ月に払う", async () => {
    expect(await due({ base: "2026-12-10", closing: 20, offset: 0, payDay: 15 })).toBe("2026-12-15");
  });

  it("年をまたぐ: 12 月の締め後の基準日は翌年の 1 月締め", async () => {
    expect(await due({ base: "2026-12-25", closing: 20, offset: 0, payDay: 15 })).toBe("2027-01-15");
    expect(await due({ base: "2026-12-25", closing: 20, offset: 2, payDay: 15 })).toBe("2027-03-15");
  });

  it("月末締め(31・0・99)は基準日が何日でも基準日の月の末日が締め日。その 2 か月後の月末払い", async () => {
    // 締め 月末 / 2 か月後 / 支払 月末 → 12/15 の締めは 12/31 → 2 月末(2027 年は 28 日)
    expect(await due({ base: "2026-12-15", closing: 31, offset: 2, payDay: 31 })).toBe("2027-02-28");
    expect(await due({ base: "2026-12-15", closing: 0, offset: 2, payDay: 0 })).toBe("2027-02-28");
    expect(await due({ base: "2026-12-31", closing: 99, offset: 2, payDay: 99 })).toBe("2027-02-28");
  });

  it("支払日が 31 の月末払いと 0 / 99 は同じ(31 日がない月は月末)", async () => {
    expect(await due({ base: "2026-11-10", closing: 20, offset: 0, payDay: 31 })).toBe("2026-11-30");
    expect(await due({ base: "2026-11-10", closing: 20, offset: 0, payDay: 99 })).toBe("2026-11-30");
    expect(await due({ base: "2026-11-10", closing: 20, offset: 0, payDay: 0 })).toBe("2026-11-30");
  });

  it("2 月の支払日 30: 平年は 2 月 28 日に寄せる", async () => {
    // 締め月末(12/31)の 2 か月後 = 2 月。払い日 30 日は 2 月の 28 日
    expect(await due({ base: "2026-12-15", closing: 31, offset: 2, payDay: 30 })).toBe("2027-02-28");
  });

  it("うるう年の 2 月の支払日 30: 閏年は 2 月 29 日に寄せる", async () => {
    // 2028 年は閏年。12/15 締め(月末締め)の 2 か月後 = 2028 年 2 月
    expect(await due({ base: "2027-12-15", closing: 31, offset: 2, payDay: 30 })).toBe("2028-02-29");
    expect(await due({ base: "2027-12-15", closing: 31, offset: 2, payDay: 29 })).toBe("2028-02-29");
    expect(await due({ base: "2027-12-15", closing: 31, offset: 2, payDay: 28 })).toBe("2028-02-28");
  });

  it("締め日が月の日数を超える(31 日締め)2 月の基準日: 2 月末に締める", async () => {
    // 締め 31 日: 2/10 は 2 月締め(2/28 に寄せる)→ 翌月 5 日払い = 3 月 5 日
    expect(await due({ base: "2027-02-10", closing: 31, offset: 1, payDay: 5 })).toBe("2027-03-05");
    // 2/28 は締め日の 31 日以下なので 2 月締め → 翌月 5 日払い = 3 月 5 日
    expect(await due({ base: "2027-02-28", closing: 31, offset: 1, payDay: 5 })).toBe("2027-03-05");
  });

  it("締め日 30 日で 1 月 31 日の基準日: 31 > 30 なので 2 月締め → 翌月(3 月)30 日払い", async () => {
    expect(await due({ base: "2027-01-31", closing: 30, offset: 1, payDay: 30 })).toBe("2027-03-30");
  });

  it("締め日 31 の 1 月 31 日の基準日: 31 日締めの当日なので 1 月締め(翌月末払い = 2 月末)", async () => {
    expect(await due({ base: "2027-01-31", closing: 31, offset: 1, payDay: 31 })).toBe("2027-02-28");
  });

  it("支払日 1 日は月初。基準日が 1 日で締め日 1 日なら、その月の締め", async () => {
    expect(await due({ base: "2026-12-01", closing: 1, offset: 0, payDay: 1 })).toBe("2026-12-01");
    expect(await due({ base: "2026-12-02", closing: 1, offset: 1, payDay: 1 })).toBe("2027-02-01");
  });

  it("締め日・支払月・支払日のどれかが NULL なら期日は NULL(期日未設定)", async () => {
    expect(await due({ base: "2026-12-10", closing: null, offset: 1, payDay: 10 })).toBeNull();
    expect(await due({ base: "2026-12-10", closing: 20, offset: null, payDay: 10 })).toBeNull();
    expect(await due({ base: "2026-12-10", closing: 20, offset: 1, payDay: null })).toBeNull();
    expect(await due({ base: "2026-12-10", closing: null, offset: null, payDay: null })).toBeNull();
  });

  it("超過日数 = 基準日 − 期日。期日当日は 0、期日より前は負", async () => {
    const rows = await dueDates(
      [
        { base: "2026-11-10", closing: 20, offset: 1, payDay: 10 }, // 期日 2026-12-10
        { base: "2026-10-05", closing: 20, offset: 1, payDay: 10 }, // 期日 2026-11-10
        { base: "2026-12-10", closing: 20, offset: 1, payDay: 10 }, // 期日 2027-01-10
      ],
      "2026-12-10",
    );
    expect(rows[0]).toEqual({ due: "2026-12-10", overdue: 0 });
    expect(rows[1]).toEqual({ due: "2026-11-10", overdue: 30 });
    expect(rows[2].overdue).toBe(-31);
  });

  it("入力の複数行を、1 回の SQL で順に計算する", async () => {
    const rows = await dueDates([
      { base: "2026-12-10", closing: 20, offset: 1, payDay: 10 },
      { base: "2026-12-10", closing: null, offset: 1, payDay: 10 },
      { base: "2026-12-25", closing: 20, offset: 1, payDay: 10 },
    ]);
    expect(rows.map((r) => r.due)).toEqual(["2027-01-10", null, "2027-02-10"]);
    expect(rows.map((r) => r.overdue)).toEqual([-37, null, -68]);
  });

  it("売掛(base-month): 締め日を使わず、請求日の月が締め月。請求日が締め日を過ぎていても 1 か月ずれない", async () => {
    // 締め 20 日・翌月 10 日払いでも、請求日 12/21 は 12 月の請求 → 1 月 10 日(2 月にはならない)
    expect(await due({ base: "2026-12-21", closing: 20, offset: 1, payDay: 10 }, undefined, "base-month")).toBe("2027-01-10");
    expect(await due({ base: "2026-12-10", closing: 20, offset: 1, payDay: 10 }, undefined, "base-month")).toBe("2027-01-10");
  });

  it("売掛(base-month): 締め日が NULL でも、支払月・支払日があれば期日を求める。支払月・支払日が NULL なら期日未設定", async () => {
    expect(await due({ base: "2026-12-21", closing: null, offset: 1, payDay: 10 }, undefined, "base-month")).toBe("2027-01-10");
    expect(await due({ base: "2026-12-21", closing: 20, offset: null, payDay: 10 }, undefined, "base-month")).toBeNull();
    expect(await due({ base: "2026-12-21", closing: 20, offset: 1, payDay: null }, undefined, "base-month")).toBeNull();
  });

  it("売掛(base-month): 月末払い・日数を超える支払日は、締め月の月末に寄せる", async () => {
    expect(await due({ base: "2027-01-31", closing: 20, offset: 1, payDay: 31 }, undefined, "base-month")).toBe("2027-02-28");
    expect(await due({ base: "2027-12-15", closing: 20, offset: 2, payDay: 30 }, undefined, "base-month")).toBe("2028-02-29");
    expect(await due({ base: "2026-12-31", closing: 20, offset: 0, payDay: 0 }, undefined, "base-month")).toBe("2026-12-31");
  });
});
