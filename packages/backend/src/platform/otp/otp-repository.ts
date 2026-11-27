import { drizzle } from "drizzle-orm/d1";
import { and, count, desc, eq, gt, gte, isNull, lt, sql } from "drizzle-orm";
import * as schema from "../../db/otp-schema";
import { hashLoginOtpCode } from "../auth/login-otp";

export class OtpRepository {
  private db;

  constructor(dbOtp: D1Database) {
    this.db = drizzle(dbOtp, { schema });
  }

  async insertChallenge(data: {
    id: string;
    documentType: string;
    documentId: string;
    attachmentId: string;
    email: string;
    otpCode: string;
    expiresAt: Date;
    createdAt: Date;
  }) {
    // BUG-122: コードは平文で保存しない。チャレンジのIDと合わせた SHA-256 にする(ログイン OTP と同じ計算。同じコードでも行ごとに値が変わる)
    await this.db
      .insert(schema.otpChallenges)
      .values({ ...data, otpCode: await hashLoginOtpCode(data.id, data.otpCode) });
  }

  // 未失効・未検証のうち最新の1件を取得する(同一組み合わせで複数回リクエストされても直近のものを対象にする)
  async findLatestActiveChallenge(
    documentType: string,
    documentId: string,
    attachmentId: string,
    email: string,
    now: Date,
  ) {
    const rows = await this.db
      .select()
      .from(schema.otpChallenges)
      .where(
        and(
          eq(schema.otpChallenges.documentType, documentType),
          eq(schema.otpChallenges.documentId, documentId),
          eq(schema.otpChallenges.attachmentId, attachmentId),
          eq(schema.otpChallenges.email, email),
          isNull(schema.otpChallenges.verifiedAt),
          gt(schema.otpChallenges.expiresAt, now),
        ),
      )
      // BUG-122: 同じ時刻(秒)に作った複数のチャレンジ(宛先ごとの行・送り直し)から、毎回同じ1件を選ぶ(後から登録した行=最新の送信)。
      // 選ぶ行が変わると、入力の回数が行ごとに分かれて上限を超えて試せるため
      .orderBy(desc(schema.otpChallenges.createdAt), desc(sql`rowid`))
      .limit(1);
    return rows[0] || null;
  }

  // 悪用防止(同一組み合わせへのOTP発行連打)のためのレート制限用カウント
  async countRecentChallenges(
    documentType: string,
    documentId: string,
    attachmentId: string,
    email: string,
    since: Date,
  ): Promise<number> {
    const rows = await this.db
      .select({ value: count() })
      .from(schema.otpChallenges)
      .where(
        and(
          eq(schema.otpChallenges.documentType, documentType),
          eq(schema.otpChallenges.documentId, documentId),
          eq(schema.otpChallenges.attachmentId, attachmentId),
          eq(schema.otpChallenges.email, email),
          gte(schema.otpChallenges.createdAt, since),
        ),
      );
    return rows[0]?.value || 0;
  }

  // Item6 Phase6-4: 倉庫の複数連絡先対応。受信者が個別にメールアドレスを入力するステップが無く、
  // 同じOTPコードを登録済みの全連絡先へ同時送信するため、emailで絞り込まず
  // (documentType, documentId, attachmentId)のみで直近のチャレンジを引く
  async findLatestActiveChallengeAny(
    documentType: string,
    documentId: string,
    attachmentId: string,
    now: Date,
  ) {
    const rows = await this.db
      .select()
      .from(schema.otpChallenges)
      .where(
        and(
          eq(schema.otpChallenges.documentType, documentType),
          eq(schema.otpChallenges.documentId, documentId),
          eq(schema.otpChallenges.attachmentId, attachmentId),
          isNull(schema.otpChallenges.verifiedAt),
          gt(schema.otpChallenges.expiresAt, now),
        ),
      )
      // BUG-122: 同じ時刻(秒)に作った複数のチャレンジ(宛先ごとの行・送り直し)から、毎回同じ1件を選ぶ(後から登録した行=最新の送信)。
      // 選ぶ行が変わると、入力の回数が行ごとに分かれて上限を超えて試せるため
      .orderBy(desc(schema.otpChallenges.createdAt), desc(sql`rowid`))
      .limit(1);
    return rows[0] || null;
  }

  async countRecentChallengesAny(
    documentType: string,
    documentId: string,
    attachmentId: string,
    since: Date,
  ): Promise<number> {
    const rows = await this.db
      .select({ value: count() })
      .from(schema.otpChallenges)
      .where(
        and(
          eq(schema.otpChallenges.documentType, documentType),
          eq(schema.otpChallenges.documentId, documentId),
          eq(schema.otpChallenges.attachmentId, attachmentId),
          gte(schema.otpChallenges.createdAt, since),
        ),
      );
    return rows[0]?.value || 0;
  }

  // BUG-122: 入力の回数を DB の中で1増やし、増やした後の回数を返す。確認済み・上限に達している場合は増やさず null(BUG-121 と同じ)
  async claimAttempt(id: string, maxAttempts: number): Promise<number | null> {
    const t = schema.otpChallenges;
    const rows = await this.db
      .update(t)
      .set({ attemptCount: sql`${t.attemptCount} + 1` })
      .where(and(eq(t.id, id), isNull(t.verifiedAt), lt(t.attemptCount, maxAttempts)))
      .returning({ attemptCount: t.attemptCount });
    return rows[0]?.attemptCount ?? null;
  }

  // BUG-122: まだ確認済みでない場合だけ確認済みにする。更新できたら true
  async markVerified(id: string, verifiedAt: Date): Promise<boolean> {
    const t = schema.otpChallenges;
    const rows = await this.db
      .update(t)
      .set({ verifiedAt })
      .where(and(eq(t.id, id), isNull(t.verifiedAt)))
      .returning({ id: t.id });
    return rows.length > 0;
  }
}
