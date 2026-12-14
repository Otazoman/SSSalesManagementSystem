import { describe, it, expect, beforeEach } from "vitest";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import * as schema from "../../../db/schema";
import * as dealsSchema from "../../../db/deals-schema";
import { dealsRouter as dealsRouterBase } from "./index";
import { DEALS_CSV_HEADERS } from "./deals-csv-import.service";
import { asUserWithScreenPermissions, SALES_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";
import {
  dealIdMessageResponseSchema,
  dealMessageResponseSchema,
  dealAttachmentUploadResponseSchema,
  dealsCsvImportResponseSchema,
  dealListResponseSchema,
  dealOpenTasksResponseSchema,
  dealQuoteCandidatesResponseSchema,
  dealAttendeeCandidatesResponseSchema,
  prospectContactListResponseSchema,
  dealDetailResponseSchema,
  dealGroupListResponseSchema,
} from "shared/sales/deals";

// TSK-019 段階D(テスト時の検査): 商談・見込客担当者の書き込み(登録・更新・削除・タスク・添付・CSV取込)の応答が、
// shared の定義(valibot)に合うことを実際のエンドポイントで確かめる。ENABLE_RESPONSE_VALIDATION="true" で呼ぶ。
const dealsRouter = asUserWithScreenPermissions(dealsRouterBase, SALES_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const dealsDb = drizzle(env.DB_DEALS, { schema: dealsSchema });
const now = new Date("2026-09-10T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  await dealsDb.delete(dealsSchema.dealQuotes);
  await dealsDb.delete(dealsSchema.dealAttachments);
  await dealsDb.delete(dealsSchema.dealTasks);
  await dealsDb.delete(dealsSchema.dealAttendees);
  await dealsDb.delete(dealsSchema.deals);
  await dealsDb.delete(dealsSchema.dealGroups);
  await dealsDb.delete(dealsSchema.prospectContacts);
  await db.delete(schema.partnerContacts);
  await db.delete(schema.quotes);
  await db.delete(schema.partners);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.insert(schema.users).values([
    { id: "user-001", employeeNumber: "EMP001", email: "emp001@example.com", name: "営業太郎", createdAt: now, updatedAt: now },
    { id: "user-002", employeeNumber: "EMP002", email: "emp002@example.com", name: "同席花子", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.partners).values([{ id: "PR-1", name: "見込み商事", type: "PROSPECT", ...audit }]);
});

async function call(path: string, method = "GET", body?: unknown) {
  const ctx = createExecutionContext();
  const isForm = body instanceof FormData;
  const res = await dealsRouter.request(
    path,
    {
      method,
      headers: body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    },
    validatingEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

async function createProspect(name = "見込客の佐藤") {
  const res = await call("/prospect-contacts", "POST", { partnerId: "PR-1", name, departmentName: "情報システム部", position: "部長" });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(v.safeParse(dealIdMessageResponseSchema, body).success).toBe(true);
  return (body as { id: string }).id;
}

async function register(overrides: Record<string, unknown> = {}) {
  const res = await call("/register", "POST", {
    partnerId: "PR-1",
    title: "初回ヒアリング",
    dealDate: "2026-09-10",
    tasks: [{ title: "見積提出", dueDate: "2026-09-17", assigneeEmployeeNumber: "EMP001" }],
    ...overrides,
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(v.safeParse(dealIdMessageResponseSchema, body).success).toBe(true);
  return body as { id: string };
}

function buildCsv(rows: Record<string, string>[]): string {
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = rows.map((r) => DEALS_CSV_HEADERS.map((h) => quote(r[h] ?? "")).join(","));
  return [DEALS_CSV_HEADERS.join(","), ...lines].join("\n");
}

describe("見込客担当者の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST・PUT(登録・更新)は dealIdMessageResponseSchema、DELETE(削除)は dealMessageResponseSchema に合う", async () => {
    const id = await createProspect();
    const put = await call(`/prospect-contacts/${id}`, "PUT", { partnerId: "PR-1", name: "見込客の佐藤(更新)", departmentName: "総務部" });
    expect(put.status).toBe(200);
    expect(v.safeParse(dealIdMessageResponseSchema, await put.json()).success).toBe(true);
    const del = await call(`/prospect-contacts/${id}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(dealMessageResponseSchema, await del.json()).success).toBe(true);
  });
});

describe("商談の書き込みの応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("POST /register・PUT /:id は dealIdMessageResponseSchema に合う", async () => {
    const { id } = await register();
    const put = await call(`/${id}`, "PUT", {
      partnerId: "PR-1",
      title: "初回ヒアリング(更新)",
      dealDate: "2026-09-11",
      tasks: [{ title: "見積提出", dueDate: "2026-09-18", assigneeEmployeeNumber: "EMP001" }],
    });
    expect(put.status).toBe(200);
    expect(v.safeParse(dealIdMessageResponseSchema, await put.json()).success).toBe(true);
  });

  it("PUT /:id/tasks/:taskId/done は、完了・未完了の両方の応答が dealMessageResponseSchema に合う", async () => {
    const { id } = await register();
    const detail = (await (await call(`/${id}`)).json()) as { tasks: { id: string }[] };
    const taskId = detail.tasks[0].id;
    for (const isDone of [true, false]) {
      const res = await call(`/${id}/tasks/${taskId}/done`, "PUT", { isDone });
      expect(res.status).toBe(200);
      expect(v.safeParse(dealMessageResponseSchema, await res.json()).success).toBe(true);
    }
  });

  it("POST /:id/attachments(アップロード)と DELETE /:id/attachments/:attachmentId(削除)の応答は各スキーマに合う", async () => {
    const { id } = await register();
    const form = new FormData();
    form.append("file", new File(["議事録の内容"], "議事録.txt", { type: "text/plain" }));
    const up = await call(`/${id}/attachments`, "POST", form);
    expect(up.status).toBe(200);
    const upBody = await up.json();
    expect(v.safeParse(dealAttachmentUploadResponseSchema, upBody).success).toBe(true);

    const del = await call(`/${id}/attachments/${(upBody as { id: string }).id}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(dealMessageResponseSchema, await del.json()).success).toBe(true);
  });

  it("DELETE /:id(商談の削除)の応答は dealMessageResponseSchema に合う", async () => {
    const { id } = await register();
    const res = await call(`/${id}`, "DELETE");
    expect(res.status).toBe(200);
    expect(v.safeParse(dealMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register(CSV取込)の応答(新規の商談)は dealsCsvImportResponseSchema に合う", async () => {
    const csv = buildCsv([{ groupKey: "A", partnerId: "PR-1", title: "CSV商談", dealDate: "2026-09-10" }]);
    const form = new FormData();
    form.append("file", new File([csv], "deals.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", "POST", form);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(dealsCsvImportResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ created: 1, updated: 0 });
  });

  it("POST /bulk-register(CSV取込・既存の商談を dealId で更新)の応答は dealsCsvImportResponseSchema に合い、updated を数える", async () => {
    await dealsDb.insert(dealsSchema.deals).values({ id: "DL-UPD", partnerId: "PR-1", title: "更新前", dealDate: now, status: "OPEN", ...audit });
    const csv = buildCsv([{ groupKey: "A", dealId: "DL-UPD", partnerId: "PR-1", title: "更新後", dealDate: "2026-09-10" }]);
    const form = new FormData();
    form.append("file", new File([csv], "deals.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", "POST", form);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(dealsCsvImportResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ created: 0, updated: 1 });
  });

  it("CSV取込の「データ行が無い」は業務エラー(400)で、2xx の応答の形は対象にならない", async () => {
    const form = new FormData();
    form.append("file", new File([buildCsv([])], "deals.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", "POST", form);
    expect(res.status).toBe(400);
  });
});

// 商談・見込客担当者の参照系 GET(段階D): 一覧・タスク・候補・詳細が、shared の定義に合うことを確かめる
describe("商談の参照系 GET の応答が shared の定義に合う(検査フラグ on・段階D)", () => {
  it("GET / (配列・ページ付き)は dealListResponseSchema に合う", async () => {
    await register({ attendees: [{ kind: "FREE", name: "自由記入の相手" }], quoteIds: [] });
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(dealListResponseSchema, body).success).toBe(true);

    const paged = await call("/?page=1&limit=10");
    expect(paged.status).toBe(200);
    const pagedBody = await paged.json();
    expect(pagedBody).toHaveProperty("pagination");
    expect(v.safeParse(dealListResponseSchema, pagedBody).success).toBe(true);
  });

  it("GET /tasks(未完了タスク)は dealOpenTasksResponseSchema に合う", async () => {
    await register();
    const res = await call("/tasks");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(dealOpenTasksResponseSchema, body).success).toBe(true);
  });

  it("GET /quote-candidates(同じ取引先の見積)は dealQuoteCandidatesResponseSchema に合う", async () => {
    await db.insert(schema.quotes).values({
      id: "Q-DEAL-1", partnerId: "PR-1", title: "見積A", quoteDate: now, status: "APPROVED", totalAmount: 1000, taxAmount: 100,
      createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    const res = await call("/quote-candidates?partnerId=PR-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(dealQuoteCandidatesResponseSchema, body).success).toBe(true);
  });

  it("GET /attendee-candidates(取引先担当者+見込客担当者)は dealAttendeeCandidatesResponseSchema に合う", async () => {
    await db.insert(schema.partnerContacts).values({
      id: "PC-DEAL-1", partnerId: "PR-1", contactType: "PRIMARY", name: "取引先担当", status: "active",
      isEmailTarget: false, createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    await createProspect();
    const res = await call("/attendee-candidates?partnerId=PR-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { partnerContacts: unknown[]; prospectContacts: unknown[] };
    expect(body.partnerContacts).toHaveLength(1);
    expect(body.prospectContacts).toHaveLength(1);
    expect(v.safeParse(dealAttendeeCandidatesResponseSchema, body).success).toBe(true);
  });

  it("GET /prospect-contacts(見込客担当者の一覧)は prospectContactListResponseSchema に合う", async () => {
    await createProspect();
    const res = await call("/prospect-contacts?partnerId=PR-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(prospectContactListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id(商談の詳細・面談者・タスク・紐づけ見積つき)は dealDetailResponseSchema に合う", async () => {
    await db.insert(schema.quotes).values({
      id: "Q-DEAL-2", partnerId: "PR-1", title: "見積B", quoteDate: now, status: "DRAFT", totalAmount: 500, taxAmount: 50,
      createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now,
    });
    const { id } = await register({ attendees: [{ kind: "FREE", name: "自由記入の相手" }], quoteIds: ["Q-DEAL-2"] });
    const res = await call(`/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attendees: unknown[]; tasks: unknown[]; quotes: unknown[] };
    expect(body.attendees).toHaveLength(1);
    expect(body.tasks).toHaveLength(1);
    expect(body.quotes).toHaveLength(1);
    expect(v.safeParse(dealDetailResponseSchema, body).success).toBe(true);
  });
});

// REQ-034: 商談グループの応答(登録・変更・削除・一覧)と、一覧・詳細に追加した項目が shared の定義に合う
describe("商談グループの応答が shared の定義に合う(検査フラグ on・REQ-034)", () => {
  it("POST・PUT(グループ)は dealIdMessageResponseSchema、DELETE(グループ)は dealMessageResponseSchema、GET /groups は dealGroupListResponseSchema に合う", async () => {
    const post = await call("/groups", "POST", { name: "検査用グループ" });
    expect(post.status).toBe(200);
    const { id } = (await post.json()) as { id: string };
    expect(v.safeParse(dealIdMessageResponseSchema, { success: true, id, message: "" }).success).toBe(true);

    const list = await call("/groups");
    expect(list.status).toBe(200);
    expect(v.safeParse(dealGroupListResponseSchema, await list.json()).success).toBe(true);

    const put = await call(`/groups/${id}`, "PUT", { name: "検査用グループ(更新)" });
    expect(put.status).toBe(200);
    expect(v.safeParse(dealIdMessageResponseSchema, await put.json()).success).toBe(true);

    const del = await call(`/groups/${id}`, "DELETE");
    expect(del.status).toBe(200);
    expect(v.safeParse(dealMessageResponseSchema, await del.json()).success).toBe(true);
  });

  it("グループに所属する商談の一覧(groupId・groupName)と詳細(group・groupDeals)は、各スキーマに合う", async () => {
    const created = (await (await call("/groups", "POST", { name: "一覧と詳細" })).json()) as { id: string };
    const { id } = await register({ groupId: created.id });
    const list = await call(`/?groupId=${created.id}`);
    expect(v.safeParse(dealListResponseSchema, await list.json()).success).toBe(true);
    const detail = await call(`/${id}`);
    const body = await detail.json();
    expect(body).toMatchObject({ group: { id: created.id, name: "一覧と詳細" } });
    expect(v.safeParse(dealDetailResponseSchema, body).success).toBe(true);
  });
});
