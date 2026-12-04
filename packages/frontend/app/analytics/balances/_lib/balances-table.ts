import type { BalancesResponse, PayableBalanceRow, ReceivableBalanceRow } from "shared/analytics/balances";

// 金額だけの部分(行と合計で共通)
type ReceivableAmounts = Omit<ReceivableBalanceRow, "partnerId" | "partnerName">;
type PayableAmounts = Omit<PayableBalanceRow, "partnerId" | "partnerName">;

// 売掛・買掛の残高の表(画面の表と、同じ内容の CSV)。画面に出している値だけを使う(CSV は再取得しない)
// 経過の基準: due = 支払期日から(期日前・期日超過の区分) / sales = 売上日(売掛は請求日)・仕入日からの日数
export type BalanceBasis = "due" | "sales";

export interface BalanceTableRow {
  partnerId: string;
  partnerName: string;
  values: number[];
}

export interface BalanceTable {
  partnerHeader: string;
  headers: string[];
  rows: BalanceTableRow[];
  totals: number[];
}

const SALES_AGING_HEADERS = ["0〜30日", "31〜60日", "61〜90日", "91日以上"];
const DUE_AGING_HEADERS = ["期日前", "期日超過 1〜30日", "期日超過 31〜60日", "期日超過 61〜90日", "期日超過 91日以上", "期日未設定"];

// 区分の列(基準により列が変わる)。残高の列は基準によらず同じ
function agingValues(r: ReceivableAmounts | PayableAmounts, basis: BalanceBasis): number[] {
  if (basis === "due") {
    return [r.dueNotYet, r.dueOverdue1To30, r.dueOverdue31To60, r.dueOverdue61To90, r.dueOverdue91Plus, r.dueUnset];
  }
  return [r.aging0To30, r.aging31To60, r.aging61To90, r.aging91Plus];
}

export function buildBalanceTable(data: BalancesResponse, basis: BalanceBasis): BalanceTable {
  const agingHeaders = basis === "due" ? DUE_AGING_HEADERS : SALES_AGING_HEADERS;

  if (data.kind === "receivable") {
    const values = (r: ReceivableAmounts) => [
      ...agingValues(r, basis),
      r.billingBalance,
      r.advanceBillingBalance,
      r.unbilledSales,
      r.unappliedReceipts,
    ];
    return {
      partnerHeader: "得意先",
      headers: [...agingHeaders, "請求残(計)", "うち前受請求", "未請求の売上", "仮受(未紐づけの入金)"],
      rows: data.rows.map((r) => ({ partnerId: r.partnerId, partnerName: r.partnerName ?? "", values: values(r) })),
      totals: values(data.totals),
    };
  }

  const values = (r: PayableAmounts) => [...agingValues(r, basis), r.payableBalance, r.unappliedDisbursements];
  return {
    partnerHeader: "仕入先",
    headers: [...agingHeaders, "買掛残(計)", "仮払(未紐づけの支払)"],
    rows: data.rows.map((r) => ({ partnerId: r.partnerId, partnerName: r.partnerName ?? "", values: values(r) })),
    totals: values(data.totals),
  };
}

// CSV の1項目(カンマ・引用符・改行を含む時は引用符で囲む)
function csvField(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function balanceCsv(table: BalanceTable): string {
  const lines = [
    ["取引先コード", table.partnerHeader, ...table.headers].map(csvField).join(","),
    ...table.rows.map((r) => [r.partnerId, r.partnerName, ...r.values].map(csvField).join(",")),
    ["", "合計", ...table.totals].map(csvField).join(","),
  ];
  // Excel で文字化けしないよう UTF-8 の BOM を付ける
  return `﻿${lines.join("\r\n")}\r\n`;
}
