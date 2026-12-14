import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import * as schema from "../../../db/schema";

// BUG-141: 承認(単体・一括)で、承認の反映が残数量を超えると失敗し、申請は承認待ちのまま残ることを確かめる。
// 一括承認では、同じ受注明細の下書き2件のうち2件目は、1件目を書き込んだ後に読むため承認されない

vi.mock("../../../workflow-engine/notifier", () => ({
  sendWorkflowMail: vi.fn(async () => {}),
}));

import { WorkflowTasksBulkService } from "./workflow-tasks-bulk.service";
import { WorkflowTasksApprovalService } from "./workflow-tasks-approval.service";
import { createTestRequestScope } from "../../../platform/http/request-scope.test-helper";

const db = drizzle(env.DB, { schema });
const now = new Date();

beforeEach(async () => {
  await env.COMPANY_SETTINGS.put("config", JSON.stringify({}));
  await db.delete(schema.masterApprovalContexts);
  await db.delete(schema.masterApprovalRequests);
  await db.delete(schema.workflowLogs);
  await db.delete(schema.approvalFlowSteps);
  await db.delete(schema.approvalFlows);
  await db.delete(schema.userRoles);
  await db.delete(schema.salesInvoiceItems);
  await db.delete(schema.salesInvoices);
  await db.delete(schema.salesOrderItems);
  await db.delete(schema.salesOrders);
  await db.delete(schema.partners);
  await db.delete(schema.roles);
  await db.delete(schema.users);
  await db.delete(schema.taxCategories);

  await db.insert(schema.users).values([
    { id: "applicant-1", employeeNumber: "EMP-applicant", email: "a@example.com", name: "申請者", createdAt: now, updatedAt: now },
    { id: "approver-1", employeeNumber: "EMP-approver", email: "b@example.com", name: "承認者", createdAt: now, updatedAt: now },
  ]);
  await db.insert(schema.roles).values({ id: "role1", name: "role1", createdAt: now });
  await db.insert(schema.userRoles).values({ userId: "approver-1", roleId: "role1", departmentSurrogateId: null });
  await db.insert(schema.partners).values({
    id: "partner-1",
    name: "取引先1",
    createdBy: "EMP-applicant",
    createdAt: now,
    updatedBy: "EMP-applicant",
    updatedAt: now,
  });
  await db.insert(schema.taxCategories).values({ code: "TAX_10", name: "10%標準税率", taxType: "STANDARD", taxRate: 0.1 });
  await db.insert(schema.approvalFlows).values({
    id: "flow-sales",
    name: "売上承認フロー",
    requestType: "sales_invoices",
    minAmount: 0,
    maxAmount: 999999999,
    isActive: true,
  });
  await db.insert(schema.approvalFlowSteps).values({
    id: "flow-sales-step-1",
    flowId: "flow-sales",
    stepOrder: 1,
    approverRoleId: "role1",
  });

  // 受注(10個)と、その明細に対する売上の下書き2件(それぞれ10個)。どちらも承認申請中
  await db.insert(schema.salesOrders).values({
    id: "SO-W1",
    partnerId: "partner-1",
    orderDate: now,
    status: "APPROVED",
    totalAmount: 11000,
    taxAmount: 1000,
    createdBy: "EMP-applicant",
    createdAt: now,
    updatedBy: "EMP-applicant",
    updatedAt: now,
  });
  await db.insert(schema.salesOrderItems).values({
    id: "SO-W1-ITEM-1",
    salesOrderId: "SO-W1",
    itemId: "ITEM-1",
    itemName: "品目A",
    quantity: 10,
    unitPrice: 1000,
    amount: 10000,
    taxCategoryCode: "TAX_10",
    sortOrder: 0,
  });
  for (const invoiceId of ["SI-W1", "SI-W2"]) {
    await db.insert(schema.salesInvoices).values({
      id: invoiceId,
      partnerId: "partner-1",
      invoiceDate: now,
      status: "PENDING_APPROVAL",
      documentType: "SALE",
      totalAmount: 11000,
      taxAmount: 1000,
      billingStatus: "UNBILLED",
      createdBy: "EMP-applicant",
      createdAt: now,
      updatedBy: "EMP-applicant",
      updatedAt: now,
    });
    await db.insert(schema.salesInvoiceItems).values({
      id: `${invoiceId}-L1`,
      salesInvoiceId: invoiceId,
      sourceOrderItemId: "SO-W1-ITEM-1",
      itemId: "ITEM-1",
      itemName: "品目A",
      quantity: 10,
      unitPrice: 1000,
      amount: 10000,
      taxCategoryCode: "TAX_10",
      sortOrder: 0,
    });
    await db.insert(schema.masterApprovalRequests).values({
      id: `REQ-${invoiceId}`,
      targetType: "sales_invoices",
      targetId: invoiceId,
      requestType: "REGISTER",
      status: "PENDING",
      applicantId: "applicant-1",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(schema.workflowLogs).values({
      id: `LOG-${invoiceId}`,
      targetType: "sales_invoices",
      targetId: invoiceId,
      approverRoleId: "role1",
      layer: 1,
      status: "PENDING",
      requestId: `REQ-${invoiceId}`,
    });
  }
}, 30000);

describe("BUG-141: 承認(一括)で残数量を超える売上は承認されない", () => {
  it("同じ受注明細の下書き2件を一括承認すると、1件目だけ承認され、2件目は承認待ちのまま残る(他の件は処理を続ける)", async () => {
    const result = await new WorkflowTasksBulkService(createTestRequestScope(env)).bulkApprove(db, {
      logIds: ["LOG-SI-W1", "LOG-SI-W2"],
      userId: "approver-1",
    });
    expect(result.message).toContain("1 件を承認しました");
    expect(result.message).toContain("失敗: 1件");

    const [first] = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, "SI-W1"));
    const [second] = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, "SI-W2"));
    expect(first.status).toBe("APPROVED");
    expect(second.status).toBe("PENDING_APPROVAL");

    const [secondLog] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "LOG-SI-W2"));
    const [secondRequest] = await db
      .select()
      .from(schema.masterApprovalRequests)
      .where(eq(schema.masterApprovalRequests.id, "REQ-SI-W2"));
    expect(secondLog.status).toBe("PENDING");
    expect(secondRequest.status).toBe("PENDING");
  });

  it("単体の承認でも、残数量を超える2件目は承認されず、申請は承認待ちのまま残る", async () => {
    const service = new WorkflowTasksApprovalService(createTestRequestScope(env));
    await service.approveTask(db, { logId: "LOG-SI-W1", requestId: "REQ-SI-W1", userId: "approver-1" });
    await expect(
      service.approveTask(db, { logId: "LOG-SI-W2", requestId: "REQ-SI-W2", userId: "approver-1" }),
    ).rejects.toThrow(/承認できません.*超過: 10/);

    const [second] = await db.select().from(schema.salesInvoices).where(eq(schema.salesInvoices.id, "SI-W2"));
    expect(second.status).toBe("PENDING_APPROVAL");
    const [secondLog] = await db.select().from(schema.workflowLogs).where(eq(schema.workflowLogs.id, "LOG-SI-W2"));
    expect(secondLog.status).toBe("PENDING");
  });
});
