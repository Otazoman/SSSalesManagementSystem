import { sql, type SQL } from "drizzle-orm";
import type { AppDb } from "../../../platform/db/create-db";
import * as schema from "../../../db/schema";
import type { SalesGroupBy } from "shared/analytics/sales";
import { jstPeriodUnixRange, signedSalesAmountSql, signedSalesQuantitySql } from "./sales-aggregation";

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
}

/**
 * 集計のキー・名前・GROUP BY に入れる式。名前は JOIN で同じ SQL から取る(主キーで1件ずつ結ぶので、読むのは集計に出る分だけ)。
 * 品目は、品目マスタが無い明細(item_id が NULL)を品目名ごとに分ける。
 */
function groupingSql(groupBy: SalesGroupBy): { key: SQL; label: SQL; groupBy: SQL[]; join: SQL } {
  const itemId = schema.salesInvoiceItems.itemId;
  const itemName = schema.salesInvoiceItems.itemName;
  const noJoin = sql``;
  switch (groupBy) {
    case "month": {
      const month = sql`strftime('%Y-%m', ${schema.salesInvoices.invoiceDate}, 'unixepoch', '+9 hours')`;
      return { key: month, label: sql`NULL`, groupBy: [month], join: noJoin };
    }
    case "partner":
      return {
        key: sql`${schema.salesInvoices.partnerId}`,
        label: sql`MAX(${schema.partners.name})`,
        groupBy: [sql`${schema.salesInvoices.partnerId}`],
        join: sql`LEFT JOIN ${schema.partners} ON ${schema.partners.id} = ${schema.salesInvoices.partnerId}`,
      };
    case "item":
      // 品目マスタの名前を優先し、無ければ明細の品目名(スナップショット)
      return {
        key: sql`${itemId}`,
        label: sql`COALESCE(MAX(${schema.items.name}), MAX(${itemName}))`,
        groupBy: [sql`${itemId}`, sql`CASE WHEN ${itemId} IS NULL THEN ${itemName} END`],
        join: sql`LEFT JOIN ${schema.items} ON ${schema.items.id} = ${itemId}`,
      };
    case "salesPerson":
      return {
        key: sql`${schema.salesInvoices.salesPersonEmployeeNumber}`,
        label: sql`MAX(${schema.users.name})`,
        groupBy: [sql`${schema.salesInvoices.salesPersonEmployeeNumber}`],
        join: sql`LEFT JOIN ${schema.users} ON ${schema.users.employeeNumber} = ${schema.salesInvoices.salesPersonEmployeeNumber}`,
      };
    case "department": {
      // 担当者の所属部門(user_roles の部門のうち最初の1つ。部門の無い担当者は null)
      const department = sql`(SELECT ur.department_surrogate_id FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id WHERE u.employee_number = ${schema.salesInvoices.salesPersonEmployeeNumber} AND ur.department_surrogate_id IS NOT NULL ORDER BY ur.department_surrogate_id LIMIT 1)`;
      return {
        key: department,
        label: sql`MAX(${schema.departments.name})`,
        groupBy: [department],
        join: sql`LEFT JOIN ${schema.departments} ON ${schema.departments.surrogateId} = ${department}`,
      };
    }
  }
}

export class SalesAnalyticsRepository {
  constructor(private readonly db: AppDb) {}

  /**
   * 承認済みの売上を、期間(invoice_date の日本時間の日付)と条件で、グループごとに集計する(SQL の GROUP BY)。
   * 原価: 品目ごとの仕入の平均単価(同じ期間の承認済みの仕入。符号は売上と同じく赤伝を差し引く)× 売上の符号付き数量。
   * 原価が分からない明細(品目が無い・同じ期間に仕入が無い)は knownNet に入れず、unknown に分けて返す。
   */
  async aggregate(period: SalesPeriod, filters: SalesFilters, groupBy: SalesGroupBy): Promise<SalesAggregateRow[]> {
    const { start, endExclusive } = jstPeriodUnixRange(period.from, period.to);
    const grouping = groupingSql(groupBy);

    const purchaseItems = schema.purchaseRecognitionItems;
    const purchases = schema.purchaseRecognitions;
    // 仕入の符号: PURCHASE は +、RETURN・DISCOUNT・CORRECTION は −(売上と同じ考え方)
    const purchaseSign = (column: typeof purchaseItems.amount | typeof purchaseItems.quantity) =>
      sql`CASE WHEN ${purchases.documentType} = 'PURCHASE' THEN ${column} ELSE -${column} END`;
    const purchaseItemCondition = filters.itemId ? sql`AND ${purchaseItems.itemId} = ${filters.itemId}` : sql``;
    const salesItemCondition = filters.itemId ? sql`AND ${schema.salesInvoiceItems.itemId} = ${filters.itemId}` : sql``;
    const salesPartnerCondition = filters.partnerId ? sql`AND ${schema.salesInvoices.partnerId} = ${filters.partnerId}` : sql``;

    const signedAmount = signedSalesAmountSql();
    const signedQuantity = signedSalesQuantitySql();
    const amountOf = (type: string) =>
      sql`COALESCE(SUM(CASE WHEN ${schema.salesInvoices.documentType} = ${type} THEN ${schema.salesInvoiceItems.amount} ELSE 0 END), 0)`;
    const known = sql`(${schema.salesInvoiceItems.itemId} IS NOT NULL AND unit_costs.unit_cost IS NOT NULL)`;

    const rows = await this.db.all<RawAggregateRow>(sql`
      WITH unit_costs AS (
        SELECT ${purchaseItems.itemId} AS item_id,
          CASE WHEN SUM(${purchaseSign(purchaseItems.quantity)}) > 0
            THEN SUM(${purchaseSign(purchaseItems.amount)}) * 1.0 / SUM(${purchaseSign(purchaseItems.quantity)})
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
        -${amountOf("RETURN")} AS returns,
        -${amountOf("DISCOUNT")} AS discounts,
        -${amountOf("CORRECTION")} AS corrections,
        COALESCE(SUM(${signedAmount}), 0) AS net_sales,
        COALESCE(SUM(CASE WHEN ${known} THEN ${signedAmount} ELSE 0 END), 0) AS known_net_sales,
        COALESCE(SUM(CASE WHEN ${known} THEN ${signedQuantity} * unit_costs.unit_cost ELSE 0 END), 0) AS cost,
        COALESCE(SUM(CASE WHEN ${known} THEN 0 ELSE ${signedAmount} END), 0) AS unknown_sales,
        SUM(CASE WHEN ${known} THEN 0 ELSE 1 END) AS unknown_count
      FROM ${schema.salesInvoiceItems}
      INNER JOIN ${schema.salesInvoices} ON ${schema.salesInvoices.id} = ${schema.salesInvoiceItems.salesInvoiceId}
      LEFT JOIN unit_costs ON unit_costs.item_id = ${schema.salesInvoiceItems.itemId}
      ${grouping.join}
      WHERE ${schema.salesInvoices.status} = 'APPROVED'
        AND ${schema.salesInvoices.invoiceDate} >= ${start}
        AND ${schema.salesInvoices.invoiceDate} < ${endExclusive}
        ${salesPartnerCondition}
        ${salesItemCondition}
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
    }));
  }
}
