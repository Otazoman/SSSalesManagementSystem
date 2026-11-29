import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, inArray, sum } from "drizzle-orm";
import { Context } from "hono";
import * as schema from "../../../db/schema";
import { Env } from "../../../types/env";
import { resolveOperatorEmployeeNumber } from "../../../platform/repository/fallback-operator";
import { combineConditions } from "../../../platform/repository/search-conditions";

// REQ-030 手順4a: 返金(refunds)の永続化。得意先への返金(direction = TO_CUSTOMER)を扱う
export class RefundsRepository {
  private db;

  constructor(d1: D1Database) {
    this.db = drizzle(d1, { schema });
  }

  getFallbackOperatorId(c: Context<{ Bindings: Env }>): Promise<string> {
    return resolveOperatorEmployeeNumber(c, this.db);
  }

  // REQ-030 手順4b: 仕入先からの返金(purchase/refunds)でも使うため、元の伝票の種類は文字列で受ける
  async findMany(direction: string, params: { partnerId?: string; sourceType?: string; sourceId?: string }) {
    const conditions = [eq(schema.refunds.direction, direction)];
    if (params.partnerId) conditions.push(eq(schema.refunds.partnerId, params.partnerId));
    if (params.sourceType) conditions.push(eq(schema.refunds.sourceType, params.sourceType));
    if (params.sourceId) conditions.push(eq(schema.refunds.sourceId, params.sourceId));
    return this.db
      .select()
      .from(schema.refunds)
      .where(combineConditions(conditions))
      .orderBy(desc(schema.refunds.refundDate), desc(schema.refunds.id));
  }

  async findById(id: string) {
    const [row] = await this.db.select().from(schema.refunds).where(eq(schema.refunds.id, id)).limit(1);
    return row ?? null;
  }

  async existsId(id: string): Promise<boolean> {
    return (await this.findById(id)) !== null;
  }

  // 元の伝票への返金の合計(承認済み・承認申請中。返せる残りから引く)
  async sumBySource(sourceType: string, sourceId: string, statuses: string[] = ["APPROVED", "PENDING"]): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(schema.refunds.amount) })
      .from(schema.refunds)
      .where(
        and(
          eq(schema.refunds.sourceType, sourceType),
          eq(schema.refunds.sourceId, sourceId),
          inArray(schema.refunds.approvalStatus, statuses),
        ),
      );
    return Number(row?.total || 0);
  }

  async insert(values: typeof schema.refunds.$inferInsert) {
    await this.db.insert(schema.refunds).values(values);
  }

  async delete(id: string) {
    await this.db.delete(schema.refunds).where(eq(schema.refunds.id, id));
  }
}
