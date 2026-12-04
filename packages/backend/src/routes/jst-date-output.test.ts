import { describe, it, expect, afterEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { createTestRequestScope } from "../platform/http/request-scope.test-helper";
import type { ReceiptsRepository } from "./inventory/receipts/receipts.repository";
import { ReceiptsCsvService } from "./inventory/receipts/receipts-csv.service";
import type { ShipmentsRepository } from "./inventory/shipments/shipments.repository";
import { ShipmentsCsvService } from "./inventory/shipments/shipments-csv.service";
import type { ShipmentInstructionsRepository } from "./inventory/shipment-instructions/shipment-instructions.repository";
import { ShipmentInstructionsService } from "./inventory/shipment-instructions/shipment-instructions.service";
import type { ReceiptInstructionsRepository } from "./inventory/receipt-instructions/receipt-instructions.repository";
import { ReceiptInstructionsService } from "./inventory/receipt-instructions/receipt-instructions.service";
import type { CashReceiptsRepository } from "./sales/cash-receipts/cash-receipts.repository";
import { CashReceiptsService } from "./sales/cash-receipts/cash-receipts.service";
import type { CashDisbursementsRepository } from "./purchase/cash-disbursements/cash-disbursements.repository";
import { CashDisbursementsService } from "./purchase/cash-disbursements/cash-disbursements.service";
import type { PaymentRepository } from "./purchase/payment/payment.repository";
import { PaymentCsvService } from "./purchase/payment/payment-csv.service";
import type { ItemStructuresRepository } from "./master/item-structures/item-structures.repository";
import { ItemStructuresService } from "./master/item-structures/item-structures.service";

// BUG-043 / TSK-019 19-33 の出力側・書き込み側のテスト。
// 現在時刻は 2026-12-02 16:00 UTC(= 日本時間 2026-12-03 01:00)。日付は日本時間の 12-03 になる
const FAKE_NOW = new Date("2026-12-02T16:00:00Z");
const INSTANT = new Date("2026-12-02T16:00:00Z");
const JST_DAY = "2026-12-03";

// 1つのメソッドだけを使う偽の repo(テストでは使わないメソッドは呼ばれない)
function asRepo<T>(methods: Partial<Record<keyof T, unknown>>): T {
  return methods as unknown as T;
}

// 作成日時などは別の日にして、日付の列だけを確かめる
const OTHER_DAY = new Date("2026-11-01T03:00:00Z");

afterEach(() => {
  vi.useRealTimers();
});

function useFakeDate() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FAKE_NOW);
}

// 書き出しの本文の行のうち、指定の文字を含む行(日付が UTC の 12-02 のままになっていないかも確かめる)
function expectJstDay(text: string, marker: string) {
  const line = text.split(/\r?\n/).find((l) => l.includes(marker)) ?? "";
  expect(line).toContain(`"${JST_DAY}"`);
  expect(line).not.toContain("2026-12-02");
}

describe("入出庫・現金の CSV: 日付の列は日本時間の日付で出る", () => {
  it("入庫履歴の入庫日", async () => {
    useFakeDate();
    const repo = asRepo<ReceiptsRepository>({
      findAllForCsv: async () => [
        { headerId: "RC-JST-1", receivedDate: INSTANT, createdAt: OTHER_DAY, status: "APPROVED", receivedQuantity: 1 },
      ],
    });
    const text = String(await new ReceiptsCsvService(repo, null as never, createTestRequestScope(env)).generateCsv({} as never));
    expectJstDay(text, "RC-JST-1");
  });

  it("出庫履歴の出庫日", async () => {
    useFakeDate();
    const repo = asRepo<ShipmentsRepository>({
      findAllForCsv: async () => [{ headerId: "SH-JST-1", shippedDate: INSTANT, createdAt: OTHER_DAY, status: "APPROVED", quantity: 1 }],
    });
    const text = String(await new ShipmentsCsvService(repo, null as never, createTestRequestScope(env)).generateCsv({} as never));
    expectJstDay(text, "SH-JST-1");
  });

  it("出荷指示の一覧の出荷予定日", async () => {
    useFakeDate();
    const repo = asRepo<ShipmentInstructionsRepository>({
      findAllForCsv: async () => [
        { headerId: "SI-JST-1", instructedShipDate: INSTANT, createdAt: OTHER_DAY, status: "CONFIRMED", instructedQuantity: 1 },
      ],
    });
    const text = String(await new ShipmentInstructionsService(repo, createTestRequestScope(env)).generateCsv({} as never));
    expectJstDay(text, "SI-JST-1");
  });

  it("出荷指示 1件の出荷予定日", async () => {
    useFakeDate();
    const repo = asRepo<ShipmentInstructionsRepository>({
      findHeaderById: async () => ({ id: "SI-JST-2", instructedShipDate: INSTANT, createdAt: OTHER_DAY, status: "CONFIRMED" }),
      findItemsByHeaderId: async () => [{ itemId: "ITEM-1", instructedQuantity: 1 }],
    });
    const text = String(await new ShipmentInstructionsService(repo, createTestRequestScope(env)).generateCsvForInstruction("SI-JST-2"));
    expectJstDay(text, "SI-JST-2");
  });

  it("入荷指示の一覧の入荷予定日", async () => {
    useFakeDate();
    const repo = asRepo<ReceiptInstructionsRepository>({
      findAllForCsv: async () => [
        { headerId: "RI-JST-1", instructedReceiveDate: INSTANT, createdAt: OTHER_DAY, status: "CONFIRMED", instructedQuantity: 1 },
      ],
    });
    const text = String(await new ReceiptInstructionsService(repo, createTestRequestScope(env)).generateCsv({} as never));
    expectJstDay(text, "RI-JST-1");
  });

  it("入荷指示 1件の入荷予定日", async () => {
    useFakeDate();
    const repo = asRepo<ReceiptInstructionsRepository>({
      findHeaderById: async () => ({ id: "RI-JST-2", instructedReceiveDate: INSTANT, createdAt: OTHER_DAY, status: "CONFIRMED" }),
      findItemsByHeaderId: async () => [{ itemId: "ITEM-1", instructedQuantity: 1 }],
    });
    const text = String(await new ReceiptInstructionsService(repo, createTestRequestScope(env)).generateCsvForInstruction("RI-JST-2"));
    expectJstDay(text, "RI-JST-2");
  });

  it("入金の入金日", async () => {
    useFakeDate();
    const repo = asRepo<CashReceiptsRepository>({
      findMany: async () => [{ id: "CR-JST-1", partnerId: "P-1", receiptDate: INSTANT, amount: 100, method: "CASH", status: "APPROVED" }],
    });
    const text = String(await new CashReceiptsService(repo, createTestRequestScope(env)).exportCsv({} as never));
    expectJstDay(text, "CR-JST-1");
  });

  it("支払の支払日", async () => {
    useFakeDate();
    const repo = asRepo<CashDisbursementsRepository>({
      findMany: async () => [{ id: "CD-JST-1", partnerId: "P-1", disbursementDate: INSTANT, amount: 100, method: "CASH", status: "APPROVED" }],
    });
    const text = String(await new CashDisbursementsService(repo, createTestRequestScope(env)).exportCsv({} as never));
    expectJstDay(text, "CD-JST-1");
  });

  it("支払消込の支払日(単体の支払の書き出し)", async () => {
    useFakeDate();
    const repo = asRepo<PaymentRepository>({
      findExportDisbursements: async () => [
        { id: "PD-JST-1", paymentHeaderId: "PH-1", paidDate: INSTANT, amount: 100, method: "CASH", reconciledById: "EMP001", reconciledAt: INSTANT, memo: null },
      ],
    });
    const text = String(await new PaymentCsvService(repo, createTestRequestScope(env)).exportDisbursementsCsv());
    expectJstDay(text, "PD-JST-1");
  });
});

describe("品目構成(BOM): 有効開始日の既定値は、今日(日本時間)の 0時(UTC)", () => {
  it("有効開始日を省略して登録すると、日本時間の今日の 0時(UTC)になる", async () => {
    useFakeDate();
    const inserted: { validFrom?: Date }[] = [];
    const repo = asRepo<ItemStructuresRepository>({
      findItemById: async () => ({ id: "ITEM-X" }),
      findByParentChildRev: async () => null,
      insert: async (row: { validFrom?: Date }) => {
        inserted.push(row);
      },
    });
    await new ItemStructuresService(repo, createTestRequestScope(env)).registerItemStructure({
      parentItemId: "PARENT-1",
      childItemId: "CHILD-1",
      quantityRequired: 1,
      status: "active",
    } as never);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].validFrom).toEqual(new Date("2026-12-03T00:00:00Z"));
  });
});
