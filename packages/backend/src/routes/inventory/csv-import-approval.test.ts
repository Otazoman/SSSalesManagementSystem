import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../db/schema";
import { stockReceiptsRouter as receiptsBase } from "./receipts/index";
import { stockShipmentsRouter as shipmentsBase } from "./shipments/index";
import { stockAuditsRouter as auditsBase } from "./audits/index";
import { stockReturnsRouter as returnsBase } from "./returns/index";
import { stockDisposalsRouter as disposalsBase } from "./disposals/index";
import { asUserWithScreenPermissions, INVENTORY_SCREEN_RESOURCES } from "../../../test/support/screen-permission";

// TSK-019 段階D: 承認フローが有効な間は、在庫の CSV 一括登録を 400 で断ること(伝票ごとの申請を作らない)を、
// 入庫・出庫・棚卸・返品・廃棄の5つの一括登録で確かめる。承認の判定は会社設定(KV の config)の is_*_approval_enabled を見る。
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };
const db = drizzle(env.DB, { schema });
const now = new Date("2026-11-15T00:00:00Z");

// TSK-008: 一括登録の API は画面の権限を確かめるため、在庫の画面の権限を持つユーザーとして呼ぶ
const routers = {
  receipts: { router: asUserWithScreenPermissions(receiptsBase, INVENTORY_SCREEN_RESOURCES), flag: "is_receiving_approval_enabled", label: "入庫" },
  shipments: { router: asUserWithScreenPermissions(shipmentsBase, INVENTORY_SCREEN_RESOURCES), flag: "is_shipping_approval_enabled", label: "出庫" },
  audits: { router: asUserWithScreenPermissions(auditsBase, INVENTORY_SCREEN_RESOURCES), flag: "is_inventory_approval_enabled", label: "棚卸" },
  returns: { router: asUserWithScreenPermissions(returnsBase, INVENTORY_SCREEN_RESOURCES), flag: "is_return_approval_enabled", label: "返品" },
  disposals: { router: asUserWithScreenPermissions(disposalsBase, INVENTORY_SCREEN_RESOURCES), flag: "is_disposal_approval_enabled", label: "廃棄" },
} as const;

beforeEach(async () => {
  await env.COMPANY_SETTINGS.delete("config");
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.users);
  await db.insert(schema.users).values({ id: "user-001", employeeNumber: "EMP001", email: "test@example.com", name: "テストユーザー", createdAt: now, updatedAt: now });
});

describe("在庫の CSV 一括登録は、承認が有効な間は 400 で断る(検査フラグ on)", () => {
  for (const [key, { router, flag, label }] of Object.entries(routers)) {
    it(`${label}(${key}): ${flag} が有効なら取り込まず、400 と理由を返す`, async () => {
      await env.COMPANY_SETTINGS.put("config", JSON.stringify({ [flag]: true }));
      const ctx = createExecutionContext();
      const res = await router.request(
        "/bulk-register",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csvData: "header\nrow" }),
        },
        validatingEnv,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toContain("承認機能が有効なため");
    });
  }
});
