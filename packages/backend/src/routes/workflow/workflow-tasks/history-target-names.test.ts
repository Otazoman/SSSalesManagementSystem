import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import * as schema from "../../../db/schema";
import { createDb } from "../../../platform/db/create-db";
import { resolveHistoryTargetNames } from "./history-target-names";

// BUG-161: 申請履歴の対象の名前の解決。対象が多くても(件数が100を超えても)、D1 の変数の上限に当たらず、名前が正しく付く
const db = createDb(env.DB);
const now = new Date("2026-09-10T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "emp001@example.com",
    name: "テスト",
    createdAt: now,
    updatedAt: now,
  });
});

describe("BUG-161: 同じ種類の名前を件数によらず解決できる", () => {
  it("同じ種類の対象120件の名前を解決でき、表に無い対象は名前に含まれない", async () => {
    const N = 120;
    const rows = Array.from({ length: N }, (_, i) => ({
      id: `HTN-P-${i + 1}`,
      name: `取引先${i + 1}`,
      type: "CUSTOMER",
      ...audit,
    }));
    // D1 は1文のバインド変数が100個までのため、5件ずつに分けて登録する
    for (let i = 0; i < N; i += 5) {
      await db.insert(schema.partners).values(rows.slice(i, i + 5));
    }

    const targets = [
      ...rows.map((r) => ({ targetType: "master_partners", targetId: r.id })),
      { targetType: "master_partners", targetId: "HTN-NOPE" },
    ];
    const names = await resolveHistoryTargetNames(db, targets);

    expect(names.size).toBe(N);
    for (let i = 1; i <= N; i++) {
      expect(names.get(`master_partners:HTN-P-${i}`)).toBe(`取引先${i}`);
    }
    expect(names.has("master_partners:HTN-NOPE")).toBe(false);
  });
});
