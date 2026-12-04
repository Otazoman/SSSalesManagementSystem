// 分析(売上・受注・発注・仕入)の共通の集計部品。符号付きの金額・数量の SQL、期間(日本時間)の扱い、
// 集計の単位(GROUP BY と名前の JOIN)を1か所にまとめる。
// 在庫の ABC 分析(routes/analytics/inventory)も、純売上の数え方をこれと同じにするためここから使う。
import { sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import * as schema from "../../../db/schema";

/**
 * 伝票の種類で符号を決めた値の SQL。positiveType の伝票は +、それ以外(返品・値引・訂正など)は −。
 * value は正の値で保存されている前提(例: 明細の金額・数量)。documentType と value は同じ結合の中の列であること。
 */
export function signedByDocumentTypeSql(documentType: AnySQLiteColumn, value: AnySQLiteColumn, positiveType: string): SQL {
  return sql`CASE WHEN ${documentType} = ${positiveType} THEN ${value} ELSE -${value} END`;
}

/** 伝票の種類ごとの合計(該当が無ければ 0)。種類が一致する行の値だけを足す */
export function sumByDocumentTypeSql(documentType: AnySQLiteColumn, value: AnySQLiteColumn, type: string): SQL {
  return sql`COALESCE(SUM(CASE WHEN ${documentType} = ${type} THEN ${value} ELSE 0 END), 0)`;
}

/**
 * 売上の明細の符号付き金額(純売上の1行分): SALE は +、RETURN・DISCOUNT・CORRECTION は −。
 * 金額は明細 sales_invoice_items.amount(税抜・正の値で保存されている前提)。
 * 使うクエリは sales_invoices と sales_invoice_items を結合していること。
 */
export function signedSalesAmountSql(): SQL {
  return signedByDocumentTypeSql(schema.salesInvoices.documentType, schema.salesInvoiceItems.amount, "SALE");
}

/** 売上の明細の符号付き数量(signedSalesAmountSql と同じ符号の決め方) */
export function signedSalesQuantitySql(): SQL {
  return signedByDocumentTypeSql(schema.salesInvoices.documentType, schema.salesInvoiceItems.quantity, "SALE");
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

/** 集計の単位。担当者は画面によらず person(売上の API の salesPerson に当たる) */
export type AnalyticsGroupKind = "month" | "partner" | "item" | "person" | "department";

/** 集計の単位ごとに使う列(画面の集計元のテーブルの列を渡す) */
export interface AnalyticsGroupingColumns {
  /** 日付(timestamp。unix 秒。月別で使う) */
  date: AnySQLiteColumn;
  /** 取引先の id(取引先別で使う。取引先マスタと LEFT JOIN する) */
  partnerId: AnySQLiteColumn;
  /** 品目の id(品目別で使う。品目が無い明細は null) */
  itemId: AnySQLiteColumn;
  /** 品目名のスナップショット(品目マスタが無い明細を品目名ごとに分ける時に使う) */
  itemName: AnySQLiteColumn;
  /** 担当者の社員番号(担当者別・部門別で使う。users の employee_number と結ぶ) */
  employeeNumber: AnySQLiteColumn;
}

/** 集計の SQL の部品。key・label は SELECT に、groupBy は GROUP BY に、join は FROM の後ろに入れる */
export interface AnalyticsGrouping {
  key: SQL;
  label: SQL;
  groupBy: SQL[];
  join: SQL;
}

/**
 * 集計の単位ごとの GROUP BY と名前の取り方。名前は JOIN で同じ SQL から取る(主キーで1件ずつ結ぶので、読むのは集計に出る分だけ)。
 * 品目は、品目マスタが無い明細(item_id が NULL)を品目名ごとに分ける。
 * 部門は担当者の所属部門(user_roles の部門のうち最初の1つ。部門の無い担当者は null)。
 */
export function analyticsGroupingSql(kind: AnalyticsGroupKind, columns: AnalyticsGroupingColumns): AnalyticsGrouping {
  const { itemId, itemName } = columns;
  const noJoin = sql``;
  switch (kind) {
    case "month": {
      const month = sql`strftime('%Y-%m', ${columns.date}, 'unixepoch', '+9 hours')`;
      return { key: month, label: sql`NULL`, groupBy: [month], join: noJoin };
    }
    case "partner":
      return {
        key: sql`${columns.partnerId}`,
        label: sql`MAX(${schema.partners.name})`,
        groupBy: [sql`${columns.partnerId}`],
        join: sql`LEFT JOIN ${schema.partners} ON ${schema.partners.id} = ${columns.partnerId}`,
      };
    case "item":
      // 品目マスタの名前を優先し、無ければ明細の品目名(スナップショット)
      return {
        key: sql`${itemId}`,
        label: sql`COALESCE(MAX(${schema.items.name}), MAX(${itemName}))`,
        groupBy: [sql`${itemId}`, sql`CASE WHEN ${itemId} IS NULL THEN ${itemName} END`],
        join: sql`LEFT JOIN ${schema.items} ON ${schema.items.id} = ${itemId}`,
      };
    case "person":
      return {
        key: sql`${columns.employeeNumber}`,
        label: sql`MAX(${schema.users.name})`,
        groupBy: [sql`${columns.employeeNumber}`],
        join: sql`LEFT JOIN ${schema.users} ON ${schema.users.employeeNumber} = ${columns.employeeNumber}`,
      };
    case "department": {
      // 担当者の所属部門(user_roles の部門のうち最初の1つ。部門の無い担当者は null)
      const department = sql`(SELECT ur.department_surrogate_id FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id WHERE u.employee_number = ${columns.employeeNumber} AND ur.department_surrogate_id IS NOT NULL ORDER BY ur.department_surrogate_id LIMIT 1)`;
      return {
        key: department,
        label: sql`MAX(${schema.departments.name})`,
        groupBy: [department],
        join: sql`LEFT JOIN ${schema.departments} ON ${schema.departments.surrogateId} = ${department}`,
      };
    }
  }
}
