import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as otpSchema from "../../../db/otp-schema";
import { otpLogsRouter } from "./index";
import { otpLogSearchResponseSchema } from "shared/admin/otp-logs";

// TSK-019 段階D(テスト時の検査): OTPダウンロードログ検索の応答が、shared の定義(valibot)に合うことを確かめる
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const otpDb = drizzle(env.DB_OTP, { schema: otpSchema });

beforeEach(async () => {
  await otpDb.delete(otpSchema.otpChallenges);
  await otpDb.insert(otpSchema.otpChallenges).values({
    id: "OTP-1",
    documentType: "sales_quote",
    documentId: "QT-1",
    attachmentId: "ATT-1",
    email: "customer@example.com",
    otpCode: "hash-value",
    expiresAt: new Date(),
    attemptCount: 0,
    createdAt: new Date(),
  });
});

async function postSearch(body: unknown) {
  const ctx = createExecutionContext();
  const res = await otpLogsRouter.request(
    "/search",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

describe("OTPダウンロードログの検索の応答が otpLogSearchResponseSchema に合う(検査フラグ on)", () => {
  it("page/limit 未指定時は配列で、形が合う", async () => {
    const res = await postSearch({});
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>[];
    expect(v.safeParse(otpLogSearchResponseSchema, body).success).toBe(true);
  });

  it("page/limit 指定時は {data, pagination} で、合う", async () => {
    const res = await postSearch({ page: 1, limit: 10 });
    expect(res.status).toBe(200);
    expect(v.safeParse(otpLogSearchResponseSchema, await res.json()).success).toBe(true);
  });
});

// 確認コードのハッシュ(otpCode)は、JSON・CSV のどちらの応答にも含めない
describe("OTPダウンロードログの応答に確認コードのハッシュを含めない", () => {
  it("検索(配列形式)の JSON に otpCode が無い", async () => {
    const res = await postSearch({});
    const text = await res.text();
    expect(text).not.toContain("otpCode");
    expect(text).not.toContain("hash-value");
    const body = JSON.parse(text) as Record<string, unknown>[];
    expect(body).toHaveLength(1);
    expect("otpCode" in body[0]).toBe(false);
  });

  it("検索(ページ形式)の JSON に otpCode が無い", async () => {
    const res = await postSearch({ page: 1, limit: 10 });
    const text = await res.text();
    expect(text).not.toContain("otpCode");
    expect(text).not.toContain("hash-value");
    const body = JSON.parse(text) as { data: Record<string, unknown>[] };
    expect(body.data).toHaveLength(1);
    expect("otpCode" in body.data[0]).toBe(false);
  });

  it("CSV に otpCode もそのハッシュ値も含まれない", async () => {
    const ctx = createExecutionContext();
    const res = await otpLogsRouter.request("/csv-download", {}, validatingEnv, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("customer@example.com");
    expect(text).not.toContain("otpCode");
    expect(text).not.toContain("hash-value");
  });
});
