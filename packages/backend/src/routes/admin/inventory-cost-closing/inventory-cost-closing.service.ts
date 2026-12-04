import { todayJst } from "shared/date/jst-date";
import type {
  InventoryCostClosingResult,
  InventoryCostClosingStatus,
  InventoryMonthDetailResponse,
  InventoryOpeningCostRow,
} from "shared/accounting/inventory-cost-closing";
import type { AppDb } from "../../../platform/db/create-db";
import type { RequestScope } from "../../../platform/http/request-scope";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";
import { buildPaginationMeta, type PaginationParams } from "../../../platform/http/pagination";
import { buildCsvContent, csvField, withBom } from "../../../platform/csv/csv-writer";
import {
  countMonthlyCostRows,
  countOpeningCostsBySource,
  findClosedMonths,
  findClosings,
  findMonthlyCostRows,
  findOpeningCostRows,
  findStockItemIds,
  type ClosingRawRow,
} from "./inventory-cost-closing.repository";
import {
  autoOpeningCostStatement,
  deleteMonthlyCostsStatement,
  insertMonthlyCostsStatement,
  upsertClosingStatement,
  upsertOpeningCostsStatement,
} from "./inventory-cost-closing.statements";
import {
  checkCloseOrder,
  nextClosingMonth,
  planReclose,
  previousClosingMonth,
} from "./inventory-cost-closing.months";
import { OPENING_COST_CSV_HEADERS, parseOpeningCostCsv } from "./opening-cost-csv";

// 在庫の月次の締め(月別総平均法)の業務。計算は SQL(inventory-cost-closing.sql.ts)で行い、ここでは順序の確認と記録・監査だけを行う
export const INVENTORY_COST_CLOSING_TABLE = "inventory_cost_closings";
const OPENING_COST_TABLE = "item_opening_costs";
/** 期首の単価の CSV 取込で、1文に入れる行数(json_each の1文)。全体の文の数が上限(50)に収まるように分ける */
const OPENING_COST_ROWS_PER_STATEMENT = 500;

type Statement = D1PreparedStatement;

function toIso(sec: number): string {
  return new Date(sec * 1000).toISOString();
}

export class InventoryCostClosingService {
  constructor(
    private readonly db: AppDb,
    private readonly scope: RequestScope,
  ) {}

  private nowSec(): number {
    return Math.floor(Date.now() / 1000);
  }

  /** 文を1回の batch(D1 の一括実行。途中で失敗したら全て取り消される)で実行する */
  private async runBatch(statements: Statement[]): Promise<void> {
    await this.db.$client.batch(statements);
  }

  /** 締めの状況(締めた月・次に締める月・警告・期首の単価の件数) */
  async getStatus(): Promise<InventoryCostClosingStatus> {
    const currentMonth = todayJst().slice(0, 7);
    const closings = await findClosings(this.db);
    const latest = closings.at(-1)?.month ?? null;
    const counts = await countOpeningCostsBySource(this.db);
    const rows = closings.map((r) => this.toClosingRow(r));
    return {
      currentMonth,
      closableUntilMonth: previousClosingMonth(currentMonth),
      hasClosing: closings.length > 0,
      latestClosedMonth: latest,
      nextMonth: latest === null ? null : nextClosingMonth(latest),
      warningCount: rows.filter((r) => r.warning).length,
      closings: rows,
      openingCosts: counts,
    };
  }

  private toClosingRow(r: ClosingRawRow) {
    return {
      month: r.month,
      closedAt: toIso(r.closed_at),
      closedBy: r.closed_by,
      memo: r.memo,
      warning: Boolean(r.warning),
    };
  }

  /** 次の月を締める(最初の1回は月を選ぶ。以後は締めた月の翌月だけ)。計算は月の1回の batch */
  async close(month: string): Promise<InventoryCostClosingResult> {
    const closings = await findClosedMonths(this.db);
    const latest = closings.at(-1) ?? null;
    const order = checkCloseOrder(month, todayJst().slice(0, 7), latest);
    if (!order.ok) throw new BadRequestError(order.message);

    const operatorId = await this.scope.operatorId();
    const nowSec = this.nowSec();
    const statements: Statement[] = [];
    if (latest === null) {
      statements.push(autoOpeningCostStatement(this.db, { firstMonth: month, operatorId, nowSec }));
    }
    statements.push(
      deleteMonthlyCostsStatement(this.db, month),
      insertMonthlyCostsStatement(this.db, { month, prevMonth: latest, calculatedAtSec: nowSec }),
      upsertClosingStatement(this.db, { month, closedBy: operatorId, closedAtSec: nowSec }),
    );
    await this.runBatch(statements);

    await this.scope.recordAuditNow("CLOSE_INVENTORY_COST_MONTH", INVENTORY_COST_CLOSING_TABLE, month, null, {
      month,
      firstClosing: latest === null,
    });
    return {
      success: true,
      message: `${month} を締めました`,
      processedMonths: [month],
      nextMonth: null,
      done: true,
    };
  }

  /**
   * 締めた月を締め直す(fromMonth 以降の締めた月を、古い順に計算し直す)。
   * 一度に計算するのは MAX_MONTHS_PER_RECLOSE_REQUEST か月まで。続きがあれば nextMonth を返すので、
   * 呼び出し側は fromMonth に nextMonth を渡して繰り返す(done になるまで)。
   */
  async reclose(fromMonth: string): Promise<InventoryCostClosingResult> {
    const closings = await findClosedMonths(this.db);
    if (!closings.includes(fromMonth)) {
      throw new BadRequestError(`${fromMonth} は締めた月ではありません`);
    }
    const plan = planReclose(closings, fromMonth);
    const operatorId = await this.scope.operatorId();
    const nowSec = this.nowSec();

    const statements: Statement[] = [];
    for (const month of plan.months) {
      const index = closings.indexOf(month);
      const prevMonth = index === 0 ? null : closings[index - 1];
      if (prevMonth === null) {
        statements.push(autoOpeningCostStatement(this.db, { firstMonth: month, operatorId, nowSec }));
      }
      statements.push(
        deleteMonthlyCostsStatement(this.db, month),
        insertMonthlyCostsStatement(this.db, { month, prevMonth, calculatedAtSec: nowSec }),
        upsertClosingStatement(this.db, { month, closedBy: operatorId, closedAtSec: nowSec }),
      );
    }
    await this.runBatch(statements);

    await this.scope.recordAuditNow("RECLOSE_INVENTORY_COST_MONTHS", INVENTORY_COST_CLOSING_TABLE, fromMonth, null, {
      processedMonths: plan.months,
      nextMonth: plan.nextMonth,
    });
    const first = plan.months[0];
    const last = plan.months[plan.months.length - 1];
    return {
      success: true,
      message: plan.done
        ? `${first} から ${last} までの締めを計算し直しました`
        : `${first} から ${last} までを計算しました。続きの計算を行います`,
      processedMonths: plan.months,
      nextMonth: plan.nextMonth,
      done: plan.done,
    };
  }

  /** 締めた月の明細(品目ごとの期首・仕入・期末と単価)。締めていない月は 404 */
  async getMonthDetail(month: string, params: PaginationParams): Promise<InventoryMonthDetailResponse> {
    const closing = (await findClosings(this.db, month))[0];
    if (!closing) throw new NotFoundError(`${month} は締めていません`);
    const [total, rows] = await Promise.all([
      countMonthlyCostRows(this.db, month),
      findMonthlyCostRows(this.db, month, params.limit, (params.page - 1) * params.limit),
    ]);
    return {
      month,
      closedAt: toIso(closing.closed_at),
      closedBy: closing.closed_by,
      warning: Boolean(closing.warning),
      data: rows.map((r) => ({
        itemId: r.item_id,
        itemName: r.item_name,
        openingQuantity: r.opening_quantity,
        openingValue: r.opening_value,
        purchaseQuantity: r.purchase_quantity,
        purchaseValue: r.purchase_value,
        closingQuantity: r.closing_quantity,
        closingValue: r.closing_value,
        unitCost: r.unit_cost,
      })),
      pagination: buildPaginationMeta(params, total),
    };
  }

  /** 期首の単価の一覧(CSV 取込と自動計算の両方) */
  async listOpeningCosts(): Promise<InventoryOpeningCostRow[]> {
    const rows = await findOpeningCostRows(this.db);
    return rows.map((r) => ({
      itemId: r.item_id,
      itemName: r.item_name,
      unitCost: r.unit_cost,
      source: r.source,
      updatedAt: toIso(r.updated_at),
    }));
  }

  /** 期首の単価の CSV 出力(そのまま取込める形) */
  async exportOpeningCostsCsv(): Promise<string> {
    const rows = await this.listOpeningCosts();
    const lines = rows.map((r) =>
      [
        csvField(r.itemId),
        csvField(r.itemName),
        csvField(r.unitCost),
        csvField(r.source),
        csvField(r.updatedAt),
      ].join(","),
    );
    return withBom(buildCsvContent([...OPENING_COST_CSV_HEADERS], lines));
  }

  /**
   * 期首の単価の CSV 取込(全行を確かめてから登録する。1行でも不正なら何も登録しない)。
   * 取り込んだ単価は、最初に締めた月を締め直した時に使われる(まだ締めていなければ最初の締めから)。
   */
  async importOpeningCostsCsv(csvText: string): Promise<number> {
    const activeIds = await findStockItemIds(this.db);
    const rows = parseOpeningCostCsv(csvText, activeIds);
    const operatorId = await this.scope.operatorId();
    const nowSec = this.nowSec();

    const statements: Statement[] = [];
    for (let i = 0; i < rows.length; i += OPENING_COST_ROWS_PER_STATEMENT) {
      statements.push(
        upsertOpeningCostsStatement(this.db, {
          rowsJson: JSON.stringify(rows.slice(i, i + OPENING_COST_ROWS_PER_STATEMENT)),
          operatorId,
          nowSec,
        }),
      );
    }
    await this.runBatch(statements);

    await this.scope.recordAuditNow("IMPORT_INVENTORY_OPENING_COST_CSV", OPENING_COST_TABLE, "CSV", null, {
      count: rows.length,
    });
    return rows.length;
  }
}
