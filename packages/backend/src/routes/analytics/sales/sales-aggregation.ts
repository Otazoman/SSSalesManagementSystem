// 分析(売上)の共通の集計部品。売上の符号付き金額・数量の SQL と、期間(日本時間)の扱いを1か所にまとめる。
// 在庫の ABC 分析(routes/analytics/inventory)も、純売上の数え方をこれと同じにするためここから使う。
import { sql, type SQL } from "drizzle-orm";
import * as schema from "../../../db/schema";

/**
 * 売上の明細の符号付き金額(純売上の1行分): SALE は +、RETURN・DISCOUNT・CORRECTION は −。
 * 金額は明細 sales_invoice_items.amount(税抜・正の値で保存されている前提)。
 * 使うクエリは sales_invoices と sales_invoice_items を結合していること。
 */
export function signedSalesAmountSql(): SQL {
  return sql`CASE WHEN ${schema.salesInvoices.documentType} = 'SALE' THEN ${schema.salesInvoiceItems.amount} ELSE -${schema.salesInvoiceItems.amount} END`;
}

/** 売上の明細の符号付き数量(signedSalesAmountSql と同じ符号の決め方) */
export function signedSalesQuantitySql(): SQL {
  return sql`CASE WHEN ${schema.salesInvoices.documentType} = 'SALE' THEN ${schema.salesInvoiceItems.quantity} ELSE -${schema.salesInvoiceItems.quantity} END`;
}

/**
 * 日本時間の期間(from 〜 to、両端を含む)を、timestamp 列(unix 秒)と比べる範囲にする。
 * 戻り値: start 以上 endExclusive 未満。日本時間は夏時間が無いため、24時間を足せば翌日の 0 時になる。
 */
export function jstPeriodUnixRange(from: string, to: string): { start: number; endExclusive: number } {
  const start = Math.floor(new Date(`${from}T00:00:00+09:00`).getTime() / 1000);
  const endExclusive = Math.floor(new Date(`${to}T00:00:00+09:00`).getTime() / 1000) + 24 * 60 * 60;
  return { start, endExclusive };
}

/**
 * 日付(YYYY-MM-DD)を n 年ずらす。同じ月日にする。存在しない日(2/29 を平年にずらした時)は、その月の末日にそろえる
 * (例: 2024-02-29 の 1 年前は 2023-02-28)。前年の期間の計算に使う。
 */
export function shiftYmdByYears(ymd: string, years: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const targetYear = y + years;
  const lastDayOfMonth = new Date(Date.UTC(targetYear, m, 0)).getUTCDate();
  const day = Math.min(d, lastDayOfMonth);
  return `${String(targetYear).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
