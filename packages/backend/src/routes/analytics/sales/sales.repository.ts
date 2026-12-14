import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { SalesGroupBy } from "shared/analytics/sales";
import {
  analyticsGroupingSql,
  jstPeriodUnixRange,
  signedAmountSql,
  signedQuantitySql,
  sumByDocumentTypeSql,
  type AnalyticsGrouping,
  type AnalyticsGroupingColumns,
} from "./sales-aggregation";

export interface SalesPeriod {
  from: string;
  to: string;
}

export interface SalesFilters {
  partnerId?: string;
  itemId?: string;
}

/** SQL の集計結果の1行(グループごと)。金額は税抜・円。cost は小数を含みうる(サービスで丸める) */
export interface SalesAggregateRow {
  key: string | null;
  label: string | null;
  sales: number;
  returns: number;
  discounts: number;
  corrections: number;
  netSales: number;
  knownNetSales: number;
  cost: number;
  unknownSales: number;
  unknownCount: number;
  /** 伝票の数(種類を問わず。同じ伝票の明細は1件にまとめる。行の中の伝票の数) */
  count: number;
}

interface RawAggregateRow {
  key: string | null;
  label: string | null;
  sales: number | null;
  returns: number | null;
  discounts: number | null;
  corrections: number | null;
  net_sales: number | null;
  known_net_sales: number | null;
  cost: number | null;
  unknown_sales: number | null;
  unknown_count: number | null;
  count: number | null;
}

/** 売上の集計の元の列(集計の単位・符号の SQL で使う) */
const SALES_GROUPING_COLUMNS: AnalyticsGroupingColumns = {
  date: schema.salesInvoices.invoiceDate,
  partnerId: schema.salesInvoices.partnerId,
  itemId: schema.salesInvoiceItems.itemId,
  itemName: schema.salesInvoiceItems.itemName,
  employeeNumber: schema.salesInvoices.salesPersonEmployeeNumber,
};

/** 売上の集計の単位(担当者は salesPerson の名前のまま、共通の person に読み替える) */
function groupingSql(groupBy: SalesGroupBy | "total"): AnalyticsGrouping {
  return analyticsGroupingSql(groupBy === "salesPerson" ? "person" : groupBy, SALES_GROUPING_COLUMNS);
}

/** 売上の条件(承認済み・売上日の期間・取引先・品目)の WHERE 句。集計と件数で同じ条件を使う */
function salesWhereSql(period: SalesPeriod, filters: SalesFilters): SQL {
  const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
  const partnerCondition = filters.partnerId ? sql`AND ${schema.salesInvoices.partnerId} = ${filters.partnerId}` : sql``;
  const itemCondition = filters.itemId ? sql`AND ${schema.salesInvoiceItems.itemId} = ${filters.itemId}` : sql``;
  return sql`
    WHERE ${schema.salesInvoices.status} = 'APPROVED'
      AND ${schema.salesInvoices.invoiceDate} >= ${start}
      AND ${schema.salesInvoices.invoiceDate} < ${endExclusive}
      ${partnerCondition}
      ${itemCondition}
  `;
}

export class SalesAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの売上を、期間(invoice_date の日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 原価: 品目ごとの仕入の平均単価(同じ期間の承認済みの仕入。符号は売上と同じく赤伝を差し引く)× 売上の符号付き数量。
   * 原価が分からない明細(品目が無い・同じ期間に仕入が無い)は knownNet に入れず、unknown に分けて返す。
   */
  async aggregate(period: SalesPeriod, filters: SalesFilters, groupBy: SalesGroupBy | "total"): Promise<SalesAggregateRow[]> {
    const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
    const grouping = groupingSql(groupBy);

    const purchaseItems = schema.purchaseRecognitionItems;
    const purchases = schema.purchaseRecognitions;
    // 仕入の符号は売上と同じ決め方(通常伝票 PURCHASE・返品・値引・訂正。analytics の共通の符号の決め方を使う)
    const purchaseAmount = signedAmountSql(purchases.documentType, purchaseItems.amount, "PURCHASE");
    const purchaseQuantity = signedQuantitySql(purchases.documentType, purchaseItems.amount, purchaseItems.quantity, "PURCHASE");
    const purchaseItemCondition = filters.itemId ? sql`AND ${purchaseItems.itemId} = ${filters.itemId}` : sql``;

    const salesDocumentType = schema.salesInvoices.documentType;
    const salesAmount = schema.salesInvoiceItems.amount;
    const signedAmount = signedAmountSql(salesDocumentType, salesAmount, "SALE");
    const signedQuantity = signedQuantitySql(salesDocumentType, salesAmount, schema.salesInvoiceItems.quantity, "SALE");
    // 種類ごとの合計は符号付き(返品・値引・訂正は負の値)。表の列の意味は従来どおり
    const amountOf = (type: string) => sumByDocumentTypeSql(salesDocumentType, signedAmount, type);
    const known = sql`(${schema.salesInvoiceItems.itemId} IS NOT NULL AND unit_costs.unit_cost IS NOT NULL)`;

    const rows = await this.db.all<RawAggregateRow>(sql`
      WITH unit_costs AS (
        SELECT ${purchaseItems.itemId} AS item_id,
          CASE WHEN SUM(${purchaseQuantity}) > 0
            THEN SUM(${purchaseAmount}) * 1.0 / SUM(${purchaseQuantity})
          END AS unit_cost
        FROM ${purchaseItems}
        INNER JOIN ${purchases} ON ${purchases.id} = ${purchaseItems.purchaseRecognitionId}
        WHERE ${purchases.status} = 'APPROVED'
          AND ${purchaseItems.itemId} IS NOT NULL
          AND ${purchases.recognitionDate} >= ${start}
          AND ${purchases.recognitionDate} < ${endExclusive}
          ${purchaseItemCondition}
        GROUP BY ${purchaseItems.itemId}
      )
      SELECT
        ${grouping.key} AS key,
        ${grouping.label} AS label,
        ${amountOf("SALE")} AS sales,
        ${amountOf("RETURN")} AS returns,
        ${amountOf("DISCOUNT")} AS discounts,
        ${amountOf("CORRECTION")} AS corrections,
        COALESCE(SUM(${signedAmount}), 0) AS net_sales,
        COALESCE(SUM(CASE WHEN ${known} THEN ${signedAmount} ELSE 0 END), 0) AS known_net_sales,
        COALESCE(SUM(CASE WHEN ${known} THEN ${signedQuantity} * unit_costs.unit_cost ELSE 0 END), 0) AS cost,
        COALESCE(SUM(CASE WHEN ${known} THEN 0 ELSE ${signedAmount} END), 0) AS unknown_sales,
        SUM(CASE WHEN ${known} THEN 0 ELSE 1 END) AS unknown_count,
        COUNT(DISTINCT ${schema.salesInvoices.id}) AS count
      FROM ${schema.salesInvoiceItems}
      INNER JOIN ${schema.salesInvoices} ON ${schema.salesInvoices.id} = ${schema.salesInvoiceItems.salesInvoiceId}
      LEFT JOIN unit_costs ON unit_costs.item_id = ${schema.salesInvoiceItems.itemId}
      ${grouping.join}
      ${salesWhereSql(period, filters)}
      GROUP BY ${sql.join(grouping.groupBy, sql`, `)}
    `);

    return rows.map((r) => ({
      key: r.key ?? null,
      label: r.label ?? null,
      sales: Number(r.sales ?? 0),
      returns: Number(r.returns ?? 0),
      discounts: Number(r.discounts ?? 0),
      corrections: Number(r.corrections ?? 0),
      netSales: Number(r.net_sales ?? 0),
      knownNetSales: Number(r.known_net_sales ?? 0),
      cost: Number(r.cost ?? 0),
      unknownSales: Number(r.unknown_sales ?? 0),
      unknownCount: Number(r.unknown_count ?? 0),
      count: Number(r.count ?? 0),
    }));
  }

  /** 期間と条件に当てはまる売上の伝票の件数(全体。グループに分けない)。種類を問わず、同じ伝票の明細は1件にまとめる */
  async countDocuments(period: SalesPeriod, filters: SalesFilters): Promise<number> {
    const rows = await this.db.all<{ count: number | null }>(sql`
      SELECT COUNT(DISTINCT ${schema.salesInvoices.id}) AS count
      FROM ${schema.salesInvoiceItems}
      INNER JOIN ${schema.salesInvoices} ON ${schema.salesInvoices.id} = ${schema.salesInvoiceItems.salesInvoiceId}
      ${salesWhereSql(period, filters)}
    `);
    return Number(rows[0]?.count ?? 0);
  }
}
