import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useOrderSaveActions } from "./useOrderSaveActions";
import type { OrderFormPayload } from "../_types";

// BUG-167: 保存直後の確認モーダルで承認申請/確定を出すかは、保存されたステータスで決まる
afterEach(() => vi.unstubAllGlobals());

function makePayload(status: string): OrderFormPayload {
  return {
    orderId: "SO-1",
    orderTitle: "件名",
    partnerId: "P-1",
    sourceQuoteId: "",
    orderDate: "2026-11-03",
    status,
    totalAmount: 1100,
    taxAmount: 100,
    memo: "",
    terms: "",
    companyDepartment: "",
    salesPersonEmployeeNumber: "EMP0002",
    inputPersonEmployeeNumber: "EMP0002",
    items: [{ itemId: "ITEM-1", itemName: "品目", inputType: "MASTER", quantity: 1, unitPrice: 1000 }],
    attachments: [],
    selectedFiles: {},
    companyName: "",
    companyZip: "",
    companyAddress: "",
    companyTel: "",
    companyFax: "",
    deliveryDate: "",
    deliveryPlace: "",
    deliveryDestinationId: null,
    paymentTerms: "",
    projectId: null,
    isPrepaid: false,
    prepaidAt: "",
    transactionType: "NORMAL",
  } as unknown as OrderFormPayload;
}

function renderSaveActions(editingId: string | null) {
  return renderHook(() =>
    useOrderSaveActions({
      partners: [{ id: "P-1", name: "得意先A" }] as never,
      editingId,
      setEditingId: vi.fn(),
      setOrderId: vi.fn(),
      setViewMode: vi.fn(),
      filters: {},
      filterStatus: "all",
      syncOrders: vi.fn(async () => {}),
      setError: vi.fn(),
      setMessage: vi.fn(),
      setWarning: vi.fn(),
      setIsSubmitting: vi.fn(),
    }),
  );
}

function stubSaveOk() {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "SO-1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
}

describe("useOrderSaveActions: 保存されたステータス(BUG-167)", () => {
  it("更新で下書きを保存した場合は DRAFT を持つ", async () => {
    stubSaveOk();
    const { result } = renderSaveActions("SO-1");
    await act(async () => {
      await result.current.handleFormSubmitAction(makePayload("DRAFT"));
    });
    expect(result.current.savedOrderSummary?.status).toBe("DRAFT");
  });

  it("更新で確定済み(APPROVED)を保存した場合は APPROVED を持つ", async () => {
    stubSaveOk();
    const { result } = renderSaveActions("SO-1");
    await act(async () => {
      await result.current.handleFormSubmitAction(makePayload("APPROVED"));
    });
    expect(result.current.savedOrderSummary?.status).toBe("APPROVED");
  });

  it("新規登録は画面のステータスに関わらず DRAFT を持つ(Backendは必ず下書きで保存する)", async () => {
    stubSaveOk();
    const { result } = renderSaveActions(null);
    await act(async () => {
      await result.current.handleFormSubmitAction(makePayload("APPROVED"));
    });
    expect(result.current.savedOrderSummary?.status).toBe("DRAFT");
  });
});
