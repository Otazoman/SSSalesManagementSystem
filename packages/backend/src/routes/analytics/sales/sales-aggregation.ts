// 分析(売上・受注・発注・仕入)の共通の集計部品。符号付きの金額・数量の SQL、期間(日本時間)の扱い、
// 集計の単位(GROUP BY と名前の JOIN)を1か所にまとめる。
// 在庫の ABC 分析(routes/analytics/inventory)も、純売上の数え方をこれと同じにするためここから使う。
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import * as schema from "../../../db/schema";

/**
 * 伝票の符号の決め方(売上・仕入・在庫の分析と、在庫の締めの計算で共通)。
 * 通常伝票(normalType。売上は SALE、仕入は PURCHASE):
 *   金額は保存値のまま(負の金額の明細 = 通常伝票の中の値引の行は、その分だけ金額を減らす)。
 *   数量は保存値のまま。ただし金額が負の明細は数量を 0 とする(値引の行は品物が動かないため)。
 * 返品(RETURN)・訂正(CORRECTION): 金額・数量とも −ABS(保存値の符号に左右されない)。
 * 値引(DISCOUNT): 金額は −ABS、数量は 0(品物が動かない)。
 * 上のどれにも当てはまらない伝票の種類は 0 とする。
 * 引数の documentType・amount・quantity は、同じ結合の中の列か SQL であること。
 */
export function signedAmountSql(documentType: SQLWrapper, amount: SQLWrapper, normalType: string): SQL {
  return sql`CASE
    WHEN ${documentType} = ${normalType} THEN ${amount}
    WHEN ${documentType} IN ('RETURN', 'CORRECTION', 'DISCOUNT') THEN -ABS(${amount})
    ELSE 0 END`;
}

/** 伝票の符号付きの数量(signedAmountSql と同じ符号の決め方。通常伝票の金額が負の明細は 0) */
export function signedQuantitySql(documentType: SQLWrapper, amount: SQLWrapper, quantity: SQLWrapper, normalType: string): SQL {
  return sql`CASE
    WHEN ${documentType} = ${normalType} THEN CASE WHEN ${amount} < 0 THEN 0 ELSE ${quantity} END
    WHEN ${documentType} IN ('RETURN', 'CORRECTION') THEN -ABS(${quantity})
    ELSE 0 END`;
}

/** 伝票の種類ごとの合計(該当が無ければ 0)。種類が一致する行の値(符号付きの値を渡す)だけを足す */
export function sumByDocumentTypeSql(documentType: SQLWrapper, value: SQLWrapper, type: string): SQL {
  return sql`COALESCE(SUM(CASE WHEN ${documentType} = ${type} THEN ${value} ELSE 0 END), 0)`;
}

/**
 * 売上の明細の符号付き金額(純売上の1行分)。金額は明細 sales_invoice_items.amount。
 * 使うクエリは sales_invoices と sales_invoice_items を結合していること。
 */
export function signedSalesAmountSql(): SQL {
  return signedAmountSql(schema.salesInvoices.documentType, schema.salesInvoiceItems.amount, "SALE");
}

/** 売上の明細の符号付き数量(signedSalesAmountSql と同じ符号の決め方) */
export function signedSalesQuantitySql(): SQL {
  return signedQuantitySql(schema.salesInvoices.documentType, schema.salesInvoiceItems.amount, schema.salesInvoiceItems.quantity, "SALE");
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
export type AnalyticsGroupKind = "month" | "partner" | "item" | "person" | "department" | "itemCategory";

/** 集計の SQL の単位。total は、グループに分けない全体の合計(品目の分類で合計を取る時に使う) */
export type AnalyticsGroupingKind = AnalyticsGroupKind | "total";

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
  /**
   * 部門の id(surrogate_id)の列。画面の部門を担当者の所属ではなく伝票の部門で数える時だけ渡す(購買申請の申請部署など)。
   * 無ければ部門は担当者の所属部門(employeeNumber から求める)になる
   */
  departmentSurrogateId?: AnySQLiteColumn;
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
 * 部門は、departmentSurrogateId が渡されていればその列の部門(伝票の部門)。渡されていなければ担当者の所属部門
 * (user_roles の部門のうち最初の1つ。部門の無い担当者は null)。
 * 品目の分類は、明細の品目が入っている分類ごとに数える(1つの品目が複数の分類に入っていれば、明細は分類の数だけ現れる)。無効(is_active = 0)の分類は数えない。
 * 分類の無い品目・品目の無い明細は key・label とも null(表示は「未分類」)。
 */
export function analyticsGroupingSql(kind: AnalyticsGroupingKind, columns: AnalyticsGroupingColumns): AnalyticsGrouping {
  const { itemId, itemName } = columns;
  const noJoin = sql``;
  switch (kind) {
    case "total":
      // 全体の合計(グループに分けない)。品目の分類の合計は、分類ごとの行の和では二重に数えるため、この集計を使う
      return { key: sql`NULL`, label: sql`NULL`, groupBy: [sql`''`], join: noJoin };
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
      if (columns.departmentSurrogateId) {
        // 伝票の部門の列(購買申請の申請部署など)をそのまま使う
        const documentDepartment = columns.departmentSurrogateId;
        return {
          key: sql`${documentDepartment}`,
          label: sql`MAX(${schema.departments.name})`,
          groupBy: [sql`${documentDepartment}`],
          join: sql`LEFT JOIN ${schema.departments} ON ${schema.departments.surrogateId} = ${documentDepartment}`,
        };
      }
      // 担当者の所属部門(user_roles の部門のうち最初の1つ。部門の無い担当者は null)
      const department = sql`(SELECT ur.department_surrogate_id FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id WHERE u.employee_number = ${columns.employeeNumber} AND ur.department_surrogate_id IS NOT NULL ORDER BY ur.department_surrogate_id LIMIT 1)`;
      return {
        key: department,
        label: sql`MAX(${schema.departments.name})`,
        groupBy: [department],
        join: sql`LEFT JOIN ${schema.departments} ON ${schema.departments.surrogateId} = ${department}`,
      };
    }
    case "itemCategory": {
      const categoryCode = schema.analysisItemCategoryItems.categoryCode;
      return {
        key: sql`${categoryCode}`,
        label: sql`MAX(${schema.analysisItemCategories.name})`,
        groupBy: [sql`${categoryCode}`],
        // 無効(is_active = 0)の分類は数えない。無効の分類だけに入る品目は分類が無いことになり、未分類に入る
        join: sql`LEFT JOIN ${schema.analysisItemCategoryItems} ON ${schema.analysisItemCategoryItems.itemId} = ${itemId} AND ${categoryCode} IN (SELECT ${schema.analysisItemCategories.code} FROM ${schema.analysisItemCategories} WHERE ${schema.analysisItemCategories.isActive} = 1) LEFT JOIN ${schema.analysisItemCategories} ON ${schema.analysisItemCategories.code} = ${categoryCode}`,
      };
    }
  }
}
