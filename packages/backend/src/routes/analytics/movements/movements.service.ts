import type { AppDb } from "../../../platform/db/create-db";
import {
  MOVEMENT_TYPE_LABELS,
  type MovementAnalyticsQuery,
  type MovementAnalyticsResponse,
  type MovementAnalyticsRow,
  type MovementDirection,
  type MovementGroupBy,
} from "shared/analytics/movements";
import { resolveGroupName, pairWithPreviousRows, previousPeriodOf, changeRateOf, totalSourceRows } from "../common/grouped-rows";
import type { AnalyticsGroupKind } from "../sales/sales-aggregation";
import { MovementsAnalyticsRepository, type MovementsAggregateRow, type MovementsPeriod } from "./movements.repository";
import { movementSourceOf } from "./movement-sources";

/** 集計の単位の名前。区分と倉庫と「担当者なし」は独自の名前にし、残りは共通の名前の付け方(担当者・部門は共通の部品)を使う */
function nameOf(groupBy: MovementGroupBy, key: string | null, label: string | null): string {
  switch (groupBy) {
    case "movementType":
      if (key === "partner") return MOVEMENT_TYPE_LABELS.partner;
      if (key === "transfer") return MOVEMENT_TYPE_LABELS.transfer;
      if (key === "noPartner") return MOVEMENT_TYPE_LABELS.noPartner;
      return "(不明)";
    case "warehouse":
      return label ?? key ?? "(倉庫なし)";
    case "orderPerson":
      // 受注・発注が無い(担当者を決められない)伝票は「担当者なし」。担当者はいても社員マスタに名前が無ければ社員番号
      if (key === null) return "担当者なし";
      return label ?? key;
    case "orderPersonDepartment":
    case "registeredByDepartment":
      return resolveGroupName("department", key, label);
    case "registeredBy":
      return resolveGroupName("person", key, label);
    case "month":
    case "partner":
    case "item":
    case "itemCategory":
      return resolveGroupName(groupBy, key, label);
  }
}

/** 並び順: 月別は時系列、それ以外は数量の多い順(同じ数量は名前順) */
function sortRows(groupBy: MovementGroupBy, rows: MovementAnalyticsRow[]): void {
  rows.sort((a, b) => {
    if (groupBy === "month") return (a.key ?? "").localeCompare(b.key ?? "");
    return b.quantity - a.quantity || a.name.localeCompare(b.name, "ja");
  });
}

/**
 * 入荷・出荷の分析(方向 direction で入荷か出荷かを決める)。期間の伝票を条件と集計の単位で集計し、
 * 比較する時は前年の同じ期間の数量を同じキーで付ける。前年だけに出てくるキーの行は、今年の値を 0 として載せる。
 */
export async function getMovementsAnalytics(
  db: AppDb,
  direction: MovementDirection,
  query: MovementAnalyticsQuery,
): Promise<MovementAnalyticsResponse> {
  const repo = new MovementsAnalyticsRepository(db, movementSourceOf(direction));
  const groupBy = query.groupBy;
  const compare = query.compare === "true";
  const filters = {
    partnerId: query.partnerId,
    itemId: query.itemId,
    warehouseId: query.warehouseId,
    movementType: query.movementType,
  };
  const period: MovementsPeriod = { from: query.from, to: query.to };
  const previousPeriod = compare ? previousPeriodOf(query.from, query.to) : null;
  // 今年と前年の組み合わせ(pairWithPreviousRows)は、月別かどうか(前年の年をそろえるか)だけを見る
  const pairKind: AnalyticsGroupKind = groupBy === "month" ? "month" : "partner";

  const [current, previous, totalCount] = await Promise.all([
    repo.aggregate(period, filters, groupBy),
    previousPeriod ? repo.aggregate(previousPeriod, filters, groupBy) : Promise.resolve<MovementsAggregateRow[]>([]),
    repo.countDocuments(period, filters),
  ]);

  // 合計は、行の和ではなく全体の集計から取る(品目の分類では、明細が複数の分類に数えられるため)
  const [totalCurrent, totalPrevious] = await Promise.all([
    totalSourceRows(groupBy, current, () => repo.aggregate(period, filters, "total")),
    totalSourceRows(groupBy, previous, async () => (previousPeriod ? repo.aggregate(previousPeriod, filters, "total") : [])),
  ]);

  const paired = pairWithPreviousRows(pairKind, current, previous, (row) => row.quantity);
  const rows: MovementAnalyticsRow[] = paired.map((p) => {
    const quantity = p.current?.quantity ?? 0;
    const previousQuantity = compare ? (p.previous ?? 0) : null;
    return {
      key: p.key,
      name: nameOf(groupBy, p.key, p.label),
      quantity,
      count: p.current?.count ?? 0,
      previousQuantity,
      changeRate: changeRateOf(quantity, previousQuantity),
    };
  });
  sortRows(groupBy, rows);

  const quantityTotal = totalCurrent.reduce((sum, row) => sum + row.quantity, 0);
  const previousTotal = previousPeriod ? totalPrevious.reduce((sum, row) => sum + row.quantity, 0) : null;

  return {
    groupBy,
    from: query.from,
    to: query.to,
    compare,
    previousFrom: previousPeriod?.from ?? null,
    previousTo: previousPeriod?.to ?? null,
    rows,
    totals: {
      quantity: quantityTotal,
      count: totalCount,
      previousQuantity: previousTotal,
      changeRate: changeRateOf(quantityTotal, previousTotal),
    },
  };
}
