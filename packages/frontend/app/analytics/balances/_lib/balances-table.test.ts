import { describe, it, expect } from "vitest";
import type { BalancesResponse } from "shared/analytics/balances";
import { balanceCsv, buildBalanceTable } from "./balances-table";

const receivable: BalancesResponse = {
  kind: "receivable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "P-1",
      partnerName: "得意先A, 株式会社",
      aging0To30: 6000,
      aging31To60: 0,
      aging61To90: 0,
      aging91Plus: 1000,
      billingBalance: 7000,
      advanceBillingBalance: 1000,
      unbilledSales: 8000,
      unappliedReceipts: 2500,
    },
  ],
  totals: {
    aging0To30: 6000,
    aging31To60: 0,
    aging61To90: 0,
    aging91Plus: 1000,
    billingBalance: 7000,
    advanceBillingBalance: 1000,
    unbilledSales: 8000,
    unappliedReceipts: 2500,
  },
  notes: [],
};

const payable: BalancesResponse = {
  kind: "payable",
  asOf: "2026-12-04",
  rows: [
    {
      partnerId: "S-1",
      partnerName: "仕入先\"A\"",
      aging0To30: -1000,
      aging31To60: 8000,
      aging61To90: 0,
      aging91Plus: 0,
      payableBalance: 7000,
      unappliedDisbursements: 3000,
    },
  ],
  totals: { aging0To30: -1000, aging31To60: 8000, aging61To90: 0, aging91Plus: 0, payableBalance: 7000, unappliedDisbursements: 3000 },
  notes: ["注記"],
};

describe("buildBalanceTable", () => {
  it("売掛: 得意先の列と、区分・請求残・前受請求・未請求・仮受の順に値を並べる", () => {
    const table = buildBalanceTable(receivable);
    expect(table.partnerHeader).toBe("得意先");
    expect(table.headers).toEqual([
      "0〜30日",
      "31〜60日",
      "61〜90日",
      "91日以上",
      "請求残(計)",
      "うち前受請求",
      "未請求の売上",
      "仮受(未紐づけの入金)",
    ]);
    expect(table.rows[0].values).toEqual([6000, 0, 0, 1000, 7000, 1000, 8000, 2500]);
    expect(table.totals).toEqual([6000, 0, 0, 1000, 7000, 1000, 8000, 2500]);
  });

  it("買掛: 仕入先の列と、買掛残・仮払を並べる", () => {
    const table = buildBalanceTable(payable);
    expect(table.partnerHeader).toBe("仕入先");
    expect(table.headers).toEqual(["0〜30日", "31〜60日", "61〜90日", "91日以上", "買掛残(計)", "仮払(未紐づけの支払)"]);
    expect(table.rows[0].values).toEqual([-1000, 8000, 0, 0, 7000, 3000]);
  });

  it("取引先名が無い時は空文字にする", () => {
    const data: BalancesResponse = {
      ...receivable,
      rows: [{ ...receivable.rows[0], partnerName: null }],
    };
    expect(buildBalanceTable(data).rows[0].partnerName).toBe("");
  });
});

describe("balanceCsv", () => {
  it("BOM 付き・CRLF で、見出し・行・合計行を出す。カンマや引用符を含む名前は引用符で囲む", () => {
    const csv = balanceCsv(buildBalanceTable(payable));
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n").filter((l) => l !== "");
    expect(lines[0]).toBe("取引先コード,仕入先,0〜30日,31〜60日,61〜90日,91日以上,買掛残(計),仮払(未紐づけの支払)");
    expect(lines[1]).toBe('S-1,"仕入先""A""",-1000,8000,0,0,7000,3000');
    expect(lines[2]).toBe(",合計,-1000,8000,0,0,7000,3000");
  });

  it("売掛の CSV の行の名前のカンマは引用符で囲まれる", () => {
    const csv = balanceCsv(buildBalanceTable(receivable));
    expect(csv).toContain('P-1,"得意先A, 株式会社",6000,0,0,1000,7000,1000,8000,2500');
  });
});
