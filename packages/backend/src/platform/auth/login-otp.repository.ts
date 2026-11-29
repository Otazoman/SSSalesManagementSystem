import { drizzle } from "drizzle-orm/d1";
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import * as schema from "../../db/otp-schema";

export type LoginOtpChallenge = typeof schema.loginOtpChallenges.$inferSelect;

// REQ-004: ログイン時の OTP のチャレンジ(OTP 用 DB の login_otp_challenges)
export class LoginOtpRepository {
  private db;

  constructor(dbOtp: D1Database) {
    this.db = drizzle(dbOtp, { schema });
  }

  async insert(data: typeof schema.loginOtpChallenges.$inferInsert) {
    await this.db.insert(schema.loginOtpChallenges).values(data);
  }

  async findById(id: string): Promise<LoginOtpChallenge | null> {
    const rows = await this.db
      .select()
      .from(schema.loginOtpChallenges)
      .where(eq(schema.loginOtpChallenges.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  // BUG-121: 入力の回数を DB の中で1増やし、増やした後の回数を返す。確認済み・上限に達している場合は増やさず null。
  // 「読んだ値 + 1」で上書きすると、同時に送られた入力が全て同じ回数を読み、上限を超えて照合できてしまうため
  async claimAttempt(id: string, maxAttempts: number): Promise<number | null> {
    const t = schema.loginOtpChallenges;
    const rows = await this.db
      .update(t)
      .set({ attemptCount: sql`${t.attemptCount} + 1` })
      .where(and(eq(t.id, id), isNull(t.verifiedAt), lt(t.attemptCount, maxAttempts)))
      .returning({ attemptCount: t.attemptCount });
    return rows[0]?.attemptCount ?? null;
  }

  // BUG-121: まだ確認済みでない場合だけ確認済みにする。更新できたら true(同時に正しいコードが送られても、セッションは1つだけ発行する)
  async markVerified(id: string, at: Date): Promise<boolean> {
    const t = schema.loginOtpChallenges;
    const rows = await this.db
      .update(t)
      .set({ verifiedAt: at })
      .where(and(eq(t.id, id), isNull(t.verifiedAt)))
      .returning({ id: t.id });
    return rows.length > 0;
  }

  // REQ-031: そのユーザーの最後に送ったチャレンジ(プロフィールでの有効化の、送り直しの間隔の判定に使う)
  async findLatestByUserId(userId: string): Promise<LoginOtpChallenge | null> {
    const rows = await this.db
      .select()
      .from(schema.loginOtpChallenges)
      .where(eq(schema.loginOtpChallenges.userId, userId))
      .orderBy(desc(schema.loginOtpChallenges.lastSentAt))
      .limit(1);
    return rows[0] ?? null;
  }

  // 再送: 新しいコードに置き換え、有効期限・試行回数を振り直す
  async replaceCode(id: string, data: { codeHash: string; channel: string; expiresAt: Date; lastSentAt: Date }) {
    await this.db
      .update(schema.loginOtpChallenges)
      .set({ ...data, attemptCount: 0 })
      .where(eq(schema.loginOtpChallenges.id, id));
  }

  async delete(id: string) {
    await this.db.delete(schema.loginOtpChallenges).where(eq(schema.loginOtpChallenges.id, id));
  }
}
