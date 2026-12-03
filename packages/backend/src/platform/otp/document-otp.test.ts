import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as otpSchema from "../../db/otp-schema";
import { verifyDocumentOtp } from "./document-otp";
import { OtpRepository } from "./otp-repository";
import { createTestRequestScope } from "../http/request-scope.test-helper";

// BUG-122: 帳票ダウンロードの確認コードの照合(全帳票で共通)
const otpDb = drizzle(env.DB_OTP, { schema: otpSchema });
const scope = createTestRequestScope(env);
const target = { documentType: "sales_quote", documentId: "Q-1", attachmentId: "A-1" };

async function seedChallenge(id: string, otpCode: string, createdAt = new Date()) {
  // BUG-122: 保存の時にハッシュにする(本番と同じ insertChallenge を使う)
  await new OtpRepository(env.DB_OTP).insertChallenge({
    ...target,
    id,
    email: `${id}@example.com`,
    otpCode,
    expiresAt: new Date(Date.now() + 10 * 60_000),
    createdAt,
  });
}

const settle = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (err: Error) => err.message,
  );

beforeEach(async () => {
  await otpDb.delete(otpSchema.otpChallenges);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({ otp_max_attempts: "3" }));
});

describe("verifyDocumentOtp(BUG-122)", () => {
  it("間違ったコードを同時にたくさん送っても、照合するのは入力の回数の上限まで", async () => {
    await seedChallenge("ch-1", "1234");
    const results = await Promise.all(Array.from({ length: 8 }, () => settle(verifyDocumentOtp(scope, { ...target, otp: "0000" }))));
    expect(results.filter((m) => m.includes("確認コードが正しくありません"))).toHaveLength(3);
    expect(results.filter((m) => m.includes("試行回数の上限"))).toHaveLength(5);
    const [row] = await otpDb.select().from(otpSchema.otpChallenges).where(eq(otpSchema.otpChallenges.id, "ch-1"));
    expect(row.attemptCount).toBe(3);
    // 上限に達した後は、正しいコードでも使えない
    expect(await settle(verifyDocumentOtp(scope, { ...target, otp: "1234" }))).toContain("試行回数の上限");
  });

  it("同じ時刻に作った宛先ごとのチャレンジ(同じコード)でも、回数は1件にまとまる", async () => {
    const createdAt = new Date();
    await seedChallenge("ch-a", "1234", createdAt);
    await seedChallenge("ch-b", "1234", createdAt);
    await seedChallenge("ch-c", "1234", createdAt);
    const results = await Promise.all(Array.from({ length: 9 }, () => settle(verifyDocumentOtp(scope, { ...target, otp: "0000" }))));
    expect(results.filter((m) => m.includes("確認コードが正しくありません"))).toHaveLength(3);
  });

  it("コードは平文で保存せず、チャレンジごとに違うハッシュにする。照合は入力から同じ計算をして行う", async () => {
    const createdAt = new Date();
    await seedChallenge("ch-a", "1234", createdAt);
    await seedChallenge("ch-b", "1234", createdAt);
    const rows = await otpDb.select().from(otpSchema.otpChallenges);
    expect(rows.every((r) => r.otpCode !== "1234" && /^[0-9a-f]{64}$/.test(r.otpCode))).toBe(true);
    expect(new Set(rows.map((r) => r.otpCode)).size).toBe(2);
    expect(await settle(verifyDocumentOtp(scope, { ...target, otp: "1234" }))).toBe("ok");
  });

  it("正しいコードを同時に送っても、確認済みにするのは1回だけ", async () => {
    await seedChallenge("ch-1", "1234");
    const results = await Promise.all(Array.from({ length: 4 }, () => settle(verifyDocumentOtp(scope, { ...target, otp: " 1234 " }))));
    expect(results.filter((m) => m === "ok")).toHaveLength(1);
    // ほかは「使用済み(無効)」か、入力の回数の上限(3回)で断る
    expect(results.filter((m) => m !== "ok").every((m) => m.includes("無効か期限切れ") || m.includes("試行回数の上限"))).toBe(true);
  });
});
