import { describe, it, expect } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { approvalsRouter } from "./index";
import { APPROVAL_TARGET_SCREENS, UNKNOWN_APPROVAL_TARGET_MESSAGE } from "./approval-permission";
import { documentCompletionRouter, COMPLETION_STAGE_SCREENS } from "../../document-completion/index";
import { listTargetTypes } from "../../../workflow-engine/target-adapters/registry";
import { SCREEN_MASTER } from "../../../constants/screens";
import { seedUserWithScreenPermissions } from "../../../../test/support/screen-permission";

// TSK-008 段階9: 本文・パスで必要な画面の権限が変わる2本(変更の申請・完了の手動設定)の確認を固定する

type Router = { request: (input: string, init?: RequestInit, env?: unknown, ctx?: ExecutionContext) => Response | Promise<Response> };

async function call(router: Router, method: string, path: string, body: unknown, cookie?: string) {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.Cookie = cookie;
  const res = await router.request(path, { method, headers, body: JSON.stringify(body) }, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

const screensOf = (targetType: string) => {
  const s = APPROVAL_TARGET_SCREENS[targetType];
  return typeof s === "string" ? [s] : [...s];
};
const KNOWN_RESOURCES = new Set(SCREEN_MASTER.map((s) => s.resource));
const ACTION_OF = { REGISTER: "create", UPDATE: "update", SUSPEND: "delete", DELETE: "delete" } as const;

describe("TSK-008 段階9: 変更の申請(POST /api/approvals/request-update)", () => {
  it("登録されている申請の種類は、すべて画面に対応している(申請の種類を足した時の漏れを防ぐ)", () => {
    expect(Object.keys(APPROVAL_TARGET_SCREENS).sort()).toEqual(listTargetTypes().sort());
    for (const targetType of listTargetTypes()) {
      for (const resource of screensOf(targetType)) expect(KNOWN_RESOURCES, `${targetType} → ${resource}`).toContain(resource);
    }
  });

  it("ログインしていなければ 401、登録されていない申請の種類は 400", async () => {
    const body = { targetType: "master_units", targetId: "U-X", requestType: "UPDATE", payload: {} };
    expect((await call(approvalsRouter, "POST", "/request-update", body)).status).toBe(401);

    const cookie = await seedUserWithScreenPermissions("approval-unknown", ["master_units:update"]);
    const res = await call(approvalsRouter, "POST", "/request-update", { ...body, targetType: "no_such_target" }, cookie);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, message: UNKNOWN_APPROVAL_TARGET_MESSAGE });
  });

  for (const targetType of listTargetTypes()) {
    for (const requestType of ["REGISTER", "UPDATE", "SUSPEND", "DELETE"] as const) {
      const action = ACTION_OF[requestType];
      it(`${targetType} の ${requestType} は ${screensOf(targetType).map((r) => `${r}:${action}`).join(" か ")} が要る`, async () => {
        const body = { targetType, targetId: "X-NOPE", requestType, payload: {} };
        const key = `${targetType}-${requestType}`;
        const resources = screensOf(targetType);

        // 参照だけ・他の操作の権限だけでは 403
        const others = resources.flatMap((r) =>
          (["read", "create", "update", "delete"] as const).filter((a) => a !== action).map((a) => `${r}:${a}`),
        );
        const denied = await call(approvalsRouter, "POST", "/request-update", body, await seedUserWithScreenPermissions(`deny:${key}`, others));
        expect(denied.status).toBe(403);

        // 必要な権限があれば権限の確認は通る(どれか1つで可の時は画面ごとに)
        for (const r of resources) {
          const allowed = await seedUserWithScreenPermissions(`allow:${r}:${key}`, [`${r}:${action}`]);
          const passed = await call(approvalsRouter, "POST", "/request-update", body, allowed);
          expect([401, 403], `${r}:${action} で通らない`).not.toContain(passed.status);
        }
      });
    }
  }

  it("本文の状態が suspended の UPDATE(承認機能が ON の時のマスタの無効化の申請)は、削除の権限で確かめる", async () => {
    const body = { targetType: "master_units", targetId: "U-X", requestType: "UPDATE", payload: { status: "suspended" } };
    const updateOnly = await seedUserWithScreenPermissions("suspend-update-only", ["master_units:read", "master_units:update"]);
    expect((await call(approvalsRouter, "POST", "/request-update", body, updateOnly)).status).toBe(403);
    const deleteOnly = await seedUserWithScreenPermissions("suspend-delete", ["master_units:delete"]);
    expect([401, 403]).not.toContain((await call(approvalsRouter, "POST", "/request-update", body, deleteOnly)).status);
    // 状態が suspended 以外の UPDATE は、今までどおり更新の権限
    const active = { ...body, payload: { status: "active" } };
    expect([401, 403]).not.toContain((await call(approvalsRouter, "POST", "/request-update", active, updateOnly)).status);
  });

  it("requestType を省略した時は UPDATE(更新の権限)として確かめる", async () => {
    const body = { targetType: "master_units", targetId: "U-X", payload: {} };
    expect((await call(approvalsRouter, "POST", "/request-update", body, await seedUserWithScreenPermissions("omit-create", ["master_units:create"]))).status).toBe(403);
    const passed = await call(approvalsRouter, "POST", "/request-update", body, await seedUserWithScreenPermissions("omit-update", ["master_units:update"]));
    expect([401, 403]).not.toContain(passed.status);
  });
});

describe("TSK-008 段階9: 完了の手動設定(PUT /api/document-completion/:stage/:id)", () => {
  it("工程の画面は、すべて実在する画面", () => {
    for (const [stage, resource] of Object.entries(COMPLETION_STAGE_SCREENS)) expect(KNOWN_RESOURCES, `${stage} → ${resource}`).toContain(resource);
  });

  for (const [stage, resource] of Object.entries(COMPLETION_STAGE_SCREENS)) {
    it(`${stage} は ${resource}:update が要る(未ログイン 401・他の操作の権限だけでは 403)`, async () => {
      const path = `/${stage}/DOC-NOPE`;
      const body = { forcedState: "COMPLETED" };
      expect((await call(documentCompletionRouter, "PUT", path, body)).status).toBe(401);
      const denied = await seedUserWithScreenPermissions(`completion-deny:${stage}`, [`${resource}:read`, `${resource}:create`, `${resource}:delete`]);
      expect((await call(documentCompletionRouter, "PUT", path, body, denied)).status).toBe(403);
      const allowed = await seedUserWithScreenPermissions(`completion-allow:${stage}`, [`${resource}:update`]);
      expect([401, 403]).not.toContain((await call(documentCompletionRouter, "PUT", path, body, allowed)).status);
    });
  }
});
