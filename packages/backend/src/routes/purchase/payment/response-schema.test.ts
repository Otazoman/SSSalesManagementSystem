import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../../../db/schema";
import { paymentRouter as paymentRouterBase } from "./index";
import {
  paymentListResponseSchema,
  paymentDetailResponseSchema,
  candidateItemReceiptsResponseSchema,
  candidateRecognitionsResponseSchema,
} from "shared/purchase/payment";
import * as v from "valibot";
import { successMessageResponseSchema } from "shared/validation/success-message";
import {
  firmBankingPreviewResponseSchema,
  paymentCreateResponseSchema,
  paymentDisbursementRecordResponseSchema,
  paymentDisbursementCancelResponseSchema,
} from "shared/purchase/payment-mutation";
import { asUserWithScreenPermissions, PURCHASE_SCREEN_RESOURCES } from "../../../../test/support/screen-permission";

// TSK-019 段階D(テスト時の検査): 支払の実際の応答(一覧・詳細)が、shared の定義(valibot)に合うことを確かめる。
// ENABLE_RESPONSE_VALIDATION="true" で呼ぶので、応答の検査(describe-route.ts)も同時に働く。
const paymentRouter = asUserWithScreenPermissions(paymentRouterBase, PURCHASE_SCREEN_RESOURCES);
const validatingEnv = { ...env, ENABLE_RESPONSE_VALIDATION: "true" };

const db = drizzle(env.DB, { schema });
const now = new Date("2026-10-01T00:00:00Z");
const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };

beforeEach(async () => {
  // 子から順に消す(段階D の書き込みの分岐で、単体支払・振込口座・仕入の明細の行を作るため)
  await db.delete(schema.journalPostingEvents);
  await db.delete(schema.paymentDisbursements);
  await db.delete(schema.paymentHeaderItems);
  await db.delete(schema.refunds);
  await db.delete(schema.cashDisbursements);
  await db.delete(schema.paymentHeaders);
  await db.delete(schema.itemReceiptHeaders);
  await db.delete(schema.purchaseRecognitionAttachments);
  await db.delete(schema.purchaseRecognitionReceipts);
  await db.delete(schema.purchaseRecognitionItems);
  await db.delete(schema.purchaseRecognitions);
  await db.delete(schema.orders);
  await db.delete(schema.partnerBankAccounts);
  await db.delete(schema.partners);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.insert(schema.users).values({
    id: "user-001",
    employeeNumber: "EMP001",
    email: "test@example.com",
    name: "テストユーザー",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.partners).values({ id: "P-1", name: "仕入先1", ...audit });
  await db.insert(schema.paymentHeaders).values({
    id: "PM-1",
    partnerId: "P-1",
    title: "支払",
    paymentDate: now,
    mode: "PER_TRANSACTION",
    status: "ISSUED",
    totalAmount: 10000,
    taxAmount: 0,
    reconciledAmount: 0,
    reconciliationStatus: "UNRECONCILED",
    ...audit,
  });
});

async function call(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const res = await paymentRouter.request(path, init, validatingEnv, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("支払の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET / (配列)の応答は paymentListResponseSchema に合う", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(v.safeParse(paymentListResponseSchema, body).success).toBe(true);
  });

  it("GET / (page・limit 指定)の応答は {data, pagination} として paymentListResponseSchema に合う", async () => {
    const res = await call("/?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(false);
    expect(v.safeParse(paymentListResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (詳細)の応答は paymentDetailResponseSchema に合う", async () => {
    const res = await call("/PM-1");
    expect(res.status).toBe(200);
    expect(v.safeParse(paymentDetailResponseSchema, await res.json()).success).toBe(true);
  });

  it("GET /:id (明細・支払消込あり)の応答は paymentDetailResponseSchema に合う", async () => {
    await db.insert(schema.paymentHeaderItems).values({
      id: "PMI-1",
      paymentHeaderId: "PM-1",
      itemName: "手入力の品目",
      amount: 10000,
      taxAmount: 0,
      sortOrder: 0,
    });
    await db.insert(schema.paymentDisbursements).values({
      id: "PD-1",
      paymentHeaderId: "PM-1",
      paidDate: new Date(),
      amount: 10000,
      method: "BANK_TRANSFER",
      reconciledById: "user-001",
      reconciledAt: new Date(),
    });
    const res = await call("/PM-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: unknown[]; disbursements: unknown[] };
    expect(body.items).toHaveLength(1);
    expect(body.disbursements).toHaveLength(1);
    expect(v.safeParse(paymentDetailResponseSchema, body).success).toBe(true);
  });

  it("GET /:id (仕入・検収・前払の発注の参照、仕入先からの返金あり)の応答は paymentDetailResponseSchema に合う", async () => {
    const audit = { createdBy: "EMP001", createdAt: now, updatedBy: "EMP001", updatedAt: now };
    await db.insert(schema.orders).values({
      id: "ORD-1",
      partnerId: "P-1",
      orderDate: now,
      orderType: "NORMAL",
      status: "APPROVED",
      currentApprovalLayer: 1,
      isPaid: true,
      paidAt: now,
      transactionType: "ADVANCE",
      title: "前払の発注",
      totalAmount: 5000,
      taxAmount: 0,
      isDirectShipment: false,
      ...audit,
    });
    await db.insert(schema.purchaseRecognitions).values({
      id: "REC-1",
      partnerId: "P-1",
      orderId: "ORD-1",
      recognitionDate: now,
      status: "APPROVED",
      documentType: "PURCHASE",
      currentApprovalLayer: 1,
      totalAmount: 5000,
      taxAmount: 0,
      paymentStatus: "UNPAID",
      ...audit,
    });
    await db.insert(schema.itemReceiptHeaders).values({
      id: "IR-1",
      orderId: "ORD-1",
      partnerId: "P-1",
      receivedDate: now,
      status: "CONFIRMED",
      currentApprovalLayer: 1,
      createdBy: "EMP001",
      createdAt: now,
    });
    await db.insert(schema.paymentHeaderItems).values([
      { id: "PMI-2", paymentHeaderId: "PM-1", purchaseRecognitionId: "REC-1", itemName: "仕入の行", amount: 5000, taxAmount: 0, sortOrder: 1 },
      { id: "PMI-3", paymentHeaderId: "PM-1", itemReceiptId: "IR-1", itemName: "検収の行", amount: 0, taxAmount: 0, sortOrder: 2 },
    ]);
    await db.insert(schema.refunds).values({
      id: "RF-1",
      direction: "FROM_SUPPLIER",
      partnerId: "P-1",
      refundDate: now,
      amount: 1000,
      method: "BANK_TRANSFER",
      sourceType: "PAYMENT",
      sourceId: "PM-1",
      approvalStatus: "APPROVED",
      ...audit,
    });
    const res = await call("/PM-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { purchaseRecognition: unknown; itemReceipt: unknown; advanceOrder: unknown }[];
      refunds: unknown[];
    };
    expect(body.items.find((i) => i.purchaseRecognition)?.advanceOrder).not.toBeNull();
    expect(body.items.find((i) => i.itemReceipt)).toBeDefined();
    expect(body.refunds).toHaveLength(1);
    expect(v.safeParse(paymentDetailResponseSchema, body).success).toBe(true);
  });
});

// 段階D: 支払の書き込み API の応答を、検査フラグ on で確かめる(CSV取込・登録・削除・承認申請・消込・消込の取消・ファームバンキングの確認)
describe("支払の候補一覧の応答が shared の定義に合う(検査フラグ on)", () => {
  it("GET /candidate-item-receipts(承認済みの検収1件あり)の応答は candidateItemReceiptsResponseSchema に合う", async () => {
    await db.insert(schema.itemReceiptHeaders).values({
      id: "IR-1",
      partnerId: "P-1",
      receivedDate: now,
      status: "APPROVED",
      createdBy: "EMP001",
      createdAt: now,
    });
    const res = await call("/candidate-item-receipts?partnerId=P-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(candidateItemReceiptsResponseSchema, body).success).toBe(true);
  });

  it("GET /candidate-recognitions(未払・承認済みの仕入1件あり)の応答は candidateRecognitionsResponseSchema に合う", async () => {
    await db.insert(schema.purchaseRecognitions).values({
      id: "RC-1",
      title: "仕入1",
      partnerId: "P-1",
      recognitionDate: now,
      status: "APPROVED",
      paymentStatus: "UNPAID",
      totalAmount: 10000,
      taxAmount: 0,
      ...audit,
    });
    const res = await call("/candidate-recognitions?partnerId=P-1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(v.safeParse(candidateRecognitionsResponseSchema, body).success).toBe(true);
  });
});

describe("支払の書き込みの応答が shared の定義に合う(検査フラグ on)", () => {
  const FB_SETTINGS = {
    fb_committer_code: "1234567890",
    fb_committer_name: "ｶﾌﾞｼｷｶﾞｲｼｬｻﾝﾌﾟﾙ",
    fb_bank_code: "0001",
    fb_bank_name: "ﾐｽﾞﾎ",
    fb_branch_code: "001",
    fb_branch_name: "ﾎﾝﾃﾝ",
    fb_account_type: "ORDINARY",
    fb_account_number: "1234567",
  };

  async function seedRecognition(id: string) {
    await db.insert(schema.purchaseRecognitions).values({
      id,
      partnerId: "P-1",
      recognitionDate: now,
      status: "APPROVED",
      documentType: "PURCHASE",
      totalAmount: 11000,
      taxAmount: 1000,
      paymentStatus: "UNPAID",
      ...audit,
    });
  }

  async function seedDraftPayment(id: string, totalAmount = 11000) {
    await db.insert(schema.paymentHeaders).values({
      id,
      partnerId: "P-1",
      title: "支払",
      paymentDate: now,
      mode: "PER_TRANSACTION",
      status: "DRAFT",
      totalAmount,
      taxAmount: 0,
      reconciledAmount: 0,
      reconciliationStatus: "UNRECONCILED",
      ...audit,
    });
  }

  function postJson(path: string, body: unknown) {
    return call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  it("POST /register(支払の新規登録)の応答は paymentCreateResponseSchema に合う", async () => {
    await seedRecognition("SR-R1");
    const res = await postJson("/register", {
      partnerId: "P-1",
      mode: "PER_TRANSACTION",
      paymentDate: now.toISOString(),
      purchaseRecognitionIds: ["SR-R1"],
    });
    expect(res.status).toBe(200);
    expect(v.safeParse(paymentCreateResponseSchema, await res.json()).success).toBe(true);
  });

  it("DELETE /:id(下書きで消込の無い支払の削除)の応答は successMessageResponseSchema に合う", async () => {
    await seedDraftPayment("PM-DEL-1");
    const res = await call("/PM-DEL-1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /:id/submit-for-approval(承認機能 ON で承認を申請)の応答は successMessageResponseSchema に合う", async () => {
    // 支払の承認は会社設定と承認フロー(requestType purchase_payment)が要る。OFF の時は申請できない(400)ので、ON の分岐を通す
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-pay", name: "flow-pay", requestType: "purchase_payment", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-pay-step-1", flowId: "flow-pay", stepOrder: 1, approverRoleId: "approver_role" });
    await seedDraftPayment("PM-SUB-1");
    const res = await postJson("/PM-SUB-1/submit-for-approval", {});
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /bulk-register(支払CSVの取込)の応答は successMessageResponseSchema に合う", async () => {
    await seedRecognition("SR-CSV-P1");
    const reg = await postJson("/register", {
      partnerId: "P-1",
      mode: "PER_TRANSACTION",
      paymentDate: now.toISOString(),
      purchaseRecognitionIds: ["SR-CSV-P1"],
    });
    const { id } = (await reg.json()) as { id: string };
    // 書き出したCSVをそのまま取り込む(列の並びを前提にしない)
    const exported = await call("/csv-download");
    expect(exported.status).toBe(200);
    const csvText = await exported.text();
    await db.delete(schema.paymentHeaderItems);
    await db.delete(schema.paymentHeaders);
    const fd = new FormData();
    fd.append("file", new File([csvText], "payments.csv", { type: "text/csv" }));
    const res = await call("/bulk-register", { method: "POST", body: fd });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
    expect(id).toBeTruthy();
  });

  it("POST /disbursements/bulk-register(支払消込CSVの取込)の応答は successMessageResponseSchema に合う", async () => {
    await seedDraftPayment("PM-DCSV-1", 10000);
    const exported = await call("/disbursements/csv-download");
    expect(exported.status).toBe(200);
    const header = "paymentHeaderId,paidDate,amount,method,memo";
    const fd = new FormData();
    fd.append("file", new File([`${header}\n"PM-DCSV-1","2026-09-25","6000","BANK_TRANSFER","内金"\n`], "recon.csv", { type: "text/csv" }));
    const res = await call("/disbursements/bulk-register", { method: "POST", body: fd });
    expect(res.status).toBe(200);
    expect(v.safeParse(successMessageResponseSchema, await res.json()).success).toBe(true);
  });

  it("POST /firm-banking-preview(振込データ作成前の確認)の応答は firmBankingPreviewResponseSchema に合う", async () => {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify(FB_SETTINGS));
    await db.insert(schema.partnerBankAccounts).values({
      id: "BANK-1",
      partnerId: "P-1",
      bankName: "ﾐﾂｲｽﾐﾄﾓ",
      bankCode: "0009",
      branchName: "ｼﾃﾝ",
      branchCode: "123",
      accountType: "ORDINARY",
      accountNumber: "7654321",
      accountHolderName: "ｶ)ﾃｽﾄｼｮｳｼﾞ",
      isDefault: true,
      ...audit,
    });
    await seedDraftPayment("PM-FB-1", 110000);
    const res = await postJson("/firm-banking-preview", { paymentHeaderIds: ["PM-FB-1"], transferDate: "2026-09-15" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(firmBankingPreviewResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ recordCount: 1, totalAmount: 110000 });
  });

  it("POST /:id/disbursements(支払消込の記録・未消込額以内)の応答は paymentDisbursementRecordResponseSchema に合う", async () => {
    await seedDraftPayment("PM-REC-1", 11000);
    const res = await postJson("/PM-REC-1/disbursements", {
      paidDate: now.toISOString(),
      amount: 5000,
      method: "BANK_TRANSFER",
      memo: null,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementRecordResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ reconciledAmount: 5000, reconciliationStatus: "PARTIALLY_RECONCILED" });
  });

  it("POST /:id/disbursements(未消込額を超える分は仮払金へ)の応答は excessAmount つきで paymentDisbursementRecordResponseSchema に合う", async () => {
    await seedDraftPayment("PM-REC-2", 10000);
    const res = await postJson("/PM-REC-2/disbursements", {
      paidDate: now.toISOString(),
      amount: 15000,
      method: "BANK_TRANSFER",
      memo: null,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementRecordResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ excessAmount: 5000, reconciledAmount: 10000 });
  });

  it("DELETE /:id/disbursements/:disbursementId(支払消込の取消・承認 OFF)の応答は paymentDisbursementCancelResponseSchema に合う", async () => {
    await seedDraftPayment("PM-CAN-1", 11000);
    expect((await postJson("/PM-CAN-1/disbursements", { paidDate: now.toISOString(), amount: 5000, method: "BANK_TRANSFER", memo: null })).status).toBe(200);
    const [disbursement] = await db.select().from(schema.paymentDisbursements).where(eq(schema.paymentDisbursements.paymentHeaderId, "PM-CAN-1"));
    const res = await call(`/PM-CAN-1/disbursements/${disbursement.id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementCancelResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ reconciledAmount: 0, reconciliationStatus: "UNRECONCILED" });
  });

  // 支払消込の承認が ON の時の分岐(記録は承認待ち、取消は取消の承認の申請)
  async function enableDisbursementApproval() {
    await env.COMPANY_SETTINGS.put("config", JSON.stringify({ is_payment_disbursement_approval_enabled: true }));
    await db.insert(schema.roles).values({ id: "approver_role", name: "approver_role", createdAt: now });
    await db.insert(schema.users).values({ id: "approver-1", employeeNumber: "approver-1", email: "approver-1@example.com", name: "承認者", isActive: true, createdAt: now, updatedAt: now });
    await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "approver_role", departmentSurrogateId: null });
    await db.insert(schema.approvalFlows).values({ id: "flow-pd", name: "flow-pd", requestType: "purchase_payment", minAmount: 0, maxAmount: 999999999, isActive: true });
    await db.insert(schema.approvalFlowSteps).values({ id: "flow-pd-step-1", flowId: "flow-pd", stepOrder: 1, approverRoleId: "approver_role" });
  }

  it("POST /:id/disbursements(支払消込の承認 ON で記録は承認待ち)の応答は paymentDisbursementRecordResponseSchema に合う", async () => {
    await enableDisbursementApproval();
    await seedDraftPayment("PM-REC-AP", 11000);
    const res = await postJson("/PM-REC-AP/disbursements", { paidDate: now.toISOString(), amount: 5000, method: "BANK_TRANSFER", memo: null });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementRecordResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ approvalPending: true });
  });

  it("DELETE /:id/disbursements/:disbursementId(支払消込の承認 ON で取消は取消の承認を申請)の応答は paymentDisbursementCancelResponseSchema に合う", async () => {
    await enableDisbursementApproval();
    await seedDraftPayment("PM-CAN-AP", 11000);
    await db.insert(schema.paymentDisbursements).values({
      id: "PD-CAN-AP",
      paymentHeaderId: "PM-CAN-AP",
      paidDate: now,
      amount: 5000,
      method: "BANK_TRANSFER",
      reconciledById: "EMP001",
      reconciledAt: now,
      approvalStatus: "APPROVED",
    });
    const res = await call("/PM-CAN-AP/disbursements/PD-CAN-AP", { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(v.safeParse(paymentDisbursementCancelResponseSchema, body).success).toBe(true);
    expect(body).toMatchObject({ approvalPending: true });
  });
});
