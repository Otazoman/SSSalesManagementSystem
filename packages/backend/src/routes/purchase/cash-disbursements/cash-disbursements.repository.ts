import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import * as schema from "../../../db/schema";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";
import { SearchCashDisbursementsQuery } from "./cash-disbursements.schema";
import type { AppContext } from "../../../platform/http/app-context";

// REQ-030 手順3b: 単体支払(cash_disbursements)の永続化。単体入金(sales/cash-receipts)と同じ形
export class CashDisbursementsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  getFallbackOperatorId(c: AppContext): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  async findMany(params: SearchCashDisbursementsQuery, limit?: number) {
    const conditions = [];
    if (params.partnerId) conditions.push(eq(schema.cashDisbursements.partnerId, params.partnerId));
    if (params.status && params.status !== "all") {
      conditions.push(eq(schema.cashDisbursements.status, params.status));
    }
    if (params.startDate) {
      conditions.push(gte(schema.cashDisbursements.disbursementDate, new Date(`${params.startDate}T00:00:00+09:00`)));
    }
    if (params.endDate) {
      const end = new Date(`${params.endDate}T00:00:00+09:00`);
      end.setDate(end.getDate() + 1);
      conditions.push(lt(schema.cashDisbursements.disbursementDate, end));
    }
    const query = this.db
      .select()
      .from(schema.cashDisbursements)
      .where(combineConditions(conditions))
      .orderBy(desc(schema.cashDisbursements.disbursementDate), desc(schema.cashDisbursements.id));
    // PERF-14: CSV 出力だけ件数を絞る(limit 指定が無い時は従来どおり全件)
    return limit === undefined ? query : query.limit(limit);
  }

  async findById(id: string) {
    const rows = await this.db.select().from(schema.cashDisbursements).where(eq(schema.cashDisbursements.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async existsId(id: string): Promise<boolean> {
    return (await this.findById(id)) !== null;
  }

  async partnerExists(partnerId: string): Promise<boolean> {
    const rows = await this.db
      .select({ id: schema.partners.id })
      .from(schema.partners)
      .where(eq(schema.partners.id, partnerId))
      .limit(1);
    return rows.length > 0;
  }

  async insert(values: typeof schema.cashDisbursements.$inferInsert) {
    await this.db.insert(schema.cashDisbursements).values(values);
  }

  // 未紐づけの場合のみ紐づけ済みへ更新する(同時操作による二重紐づけ防止)。更新できた場合true
  async markLinked(id: string, paymentHeaderId: string, operator: string): Promise<boolean> {
    const now = new Date();
    const result = await this.db
      .update(schema.cashDisbursements)
      .set({ status: "LINKED", paymentHeaderId, linkedAt: now, updatedBy: operator, updatedAt: now })
      .where(and(eq(schema.cashDisbursements.id, id), eq(schema.cashDisbursements.status, "UNLINKED")))
      .returning({ id: schema.cashDisbursements.id });
    return result.length > 0;
  }

  async revertLinked(id: string, operator: string) {
    await this.db
      .update(schema.cashDisbursements)
      .set({ status: "UNLINKED", paymentHeaderId: null, linkedAt: null, updatedBy: operator, updatedAt: new Date() })
      .where(eq(schema.cashDisbursements.id, id));
  }

  async delete(id: string) {
    await this.db.delete(schema.cashDisbursements).where(eq(schema.cashDisbursements.id, id));
  }
}
