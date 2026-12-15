import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSalesInvoiceSaveActions } from "./useSalesInvoiceSaveActions";
import type { SalesInvoiceDocumentType, SalesInvoiceFormPayload } from "../_types";

// TSK-019: useSalesInvoiceSaveActions のテスト(入力チェック・新規登録と更新の切り替え・変更申請の送信)

function makeProps(overrides: Partial<Parameters<typeof useSalesInvoiceSaveActions>[0]> = {}) {
  return {
    editingId: null as string | null,
    setEditingId: vi.fn(),
    setInvoiceId: vi.fn(),
    setViewMode: vi.fn(),
    filters: {},
    filterStatus: "all",
    syncInvoices: vi.fn(async () => {}),
    setError: vi.fn(),
    setMessage: vi.fn(),
    setIsSubmitting: vi.fn(),
    ...overrides,
  };
}

function payload(overrides: Partial<SalesInvoiceFormPayload> = {}): SalesInvoiceFormPayload {
  return {
    invoiceId: "",
    invoiceTitle: "売上A",
    partnerId: "P-1",
    salesOrderId: "",
    invoiceDate: "2026-09-01",
    status: "DRAFT",
    documentType: "NORMAL" as SalesInvoiceDocumentType,
    originalInvoiceId: "",
    totalAmount: 1100,
    taxAmount: 100,
    memo: "",
    companyDepartment: "",
    salesPersonEmployeeNumber: "E-1",
    inputPersonEmployeeNumber: "E-2",
    companyName: "自社",
    companyAddress: "",
    companyTel: "",
    companyFax: "",
    paymentTerms: "",
    projectId: "",
    items: [{ itemId: "PRD-1", itemName: "", inputType: "MASTER", quantity: 1, unitPrice: 1000 }],
    attachments: [],
    selectedFiles: {},
    ...overrides,
  };
}

function stubFetch(body: unknown = { id: "SI-1" }) {
  // 取引先名は保存後に by-ids で読む(PERF-13)。by-ids には取引先1件を返す
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const isByIds = String(input).startsWith("/api/partners/by-ids");
    const json = isByIds ? [{ id: "P-1", name: "取引先1" }] : body;
    return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSalesInvoiceSaveActions: 入力チェック", () => {
  it("品目IDが無い明細があると、保存せずエラーを出す", async () => {
    const fetchMock = stubFetch();
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(
        payload({ items: [{ itemId: "", inputType: "MASTER", quantity: 1, unitPrice: 1 }] }),
      );
    });
    expect(p.setError).toHaveBeenCalledWith("品目IDまたは品目名が未入力の明細行があります");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("直接入力の明細は品目名が無いとエラーになる", async () => {
    const fetchMock = stubFetch();
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(
        payload({ items: [{ itemId: "X", itemName: "", inputType: "DIRECT", quantity: 1, unitPrice: 1 }] }),
      );
    });
    expect(p.setError).toHaveBeenCalledWith("品目IDまたは品目名が未入力の明細行があります");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("返品・値引は元の売上の指定が無いと保存しない。赤伝(訂正)は元の売上が無くても保存できる", async () => {
    const fetchMock = stubFetch();
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(payload({ documentType: "RETURN" }));
    });
    expect(p.setError).toHaveBeenCalledWith("返品・値引の場合は対象となる元の売上の指定が必要です");
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.handleFormSubmitAction(payload({ documentType: "CORRECTION" }));
    });
    const registerCalls = fetchMock.mock.calls.filter((c) => String(c[0]).startsWith("/api/sales-invoices"));
    expect(registerCalls).toHaveLength(1);
  });
});

describe("useSalesInvoiceSaveActions: 保存", () => {
  it("新規の時は登録APIへPOSTし、保存した内容の要約を残す", async () => {
    const fetchMock = stubFetch({ id: "SI-NEW" });
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(payload());
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sales-invoices/register");
    expect(init.method).toBe("POST");
    expect(p.setMessage).toHaveBeenLastCalledWith("売上情報を新規登録しました");
    expect(result.current.savedInvoiceSummary).toEqual({
      id: "SI-NEW",
      title: "売上A",
      partnerName: "取引先1",
      totalAmount: 1100,
      // BUG-167: 新規は必ず下書きとして保存される
      status: "DRAFT",
    });
    expect(p.setIsSubmitting).toHaveBeenLastCalledWith(false);
  });

  it("編集中の時は、その売上へPUTで更新する", async () => {
    const fetchMock = stubFetch({ id: "SI-1" });
    const p = makeProps({ editingId: "SI-1" });
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(payload());
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/sales-invoices/SI-1");
    expect(init.method).toBe("PUT");
    expect(p.setMessage).toHaveBeenLastCalledWith("売上情報を更新しました");
  });

  it("送信する売上データは、空のメモを null にし、部署・プロジェクトを保存用の項目へ入れる", async () => {
    const fetchMock = stubFetch();
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(payload({ companyDepartment: " 営業部 ", projectId: "PJ-1" }));
    });
    const body = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    const data = JSON.parse(body.get("invoiceData") as string);
    expect(data.memo).toBeNull();
    expect(data.companyDepartment).toBe("営業部");
    expect(data.company_department).toBe("営業部");
    expect(data.projectId).toBe("PJ-1");
    expect(data.items[0]).toMatchObject({ itemId: "PRD-1", quantity: 1, unitPrice: 1000 });
  });

  it("保存に失敗したらエラーを出し、送信中の表示を戻す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "重複です" }), { status: 400, headers: { "Content-Type": "application/json" } })),
    );
    const p = makeProps();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleFormSubmitAction(payload());
    });
    expect(p.setError).toHaveBeenLastCalledWith("重複です");
    expect(p.setIsSubmitting).toHaveBeenLastCalledWith(false);
    expect(p.syncInvoices).not.toHaveBeenCalled();
  });
});

describe("useSalesInvoiceSaveActions: 承認済み売上の変更申請", () => {
  it("変更申請を、売上の変更の申請として送り、一覧へ戻る", async () => {
    const fetchMock = stubFetch({});
    const p = makeProps({ editingId: "SI-1" });
    const { result } = renderHook(() => useSalesInvoiceSaveActions(p));

    await act(async () => {
      await result.current.handleSubmitApprovedEditAction(payload());
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/approvals/request-update");
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ targetType: "sales_invoices", targetId: "SI-1", requestType: "UPDATE" });
    expect(sent.payload.header.totalAmount).toBe(1100);
    expect(p.setMessage).toHaveBeenLastCalledWith("売上の変更を申請しました");
    expect(p.setViewMode).toHaveBeenCalledWith("LIST");
  });

  it("編集中でない時は、申請を送らない", async () => {
    const fetchMock = stubFetch();
    const { result } = renderHook(() => useSalesInvoiceSaveActions(makeProps()));

    await act(async () => {
      await result.current.handleSubmitApprovedEditAction(payload());
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
