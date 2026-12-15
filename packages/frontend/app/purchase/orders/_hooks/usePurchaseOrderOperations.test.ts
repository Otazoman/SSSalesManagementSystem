import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook as rtlRenderHook, act, type RenderHookOptions } from "@testing-library/react";
import { usePurchaseOrderOperations } from "./usePurchaseOrderOperations";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
function renderHook<R, P>(callback: (props: P) => R, options: RenderHookOptions<P> = {}) {
  return rtlRenderHook(callback, { wrapper: SwrTestWrapper, ...options });
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePurchaseOrderOperations: BUG-061 CSV取込の上書きの確認", () => {
  const csvFile = () => new File(["id"], "orders.csv", { type: "text/csv" });
  const setup = () => {
    const fetchSpy = vi.fn(async (url: string) => (url.toString().includes("bulk-register") ? json({ message: "ok" }) : json([])));
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() =>
      usePurchaseOrderOperations({ canRead: true, isPurchaseOrderWfEnabled: false }),
    );
    const bulkCalls = () => fetchSpy.mock.calls.filter(([url]) => url.toString().includes("/api/purchase-orders/bulk-register"));
    return { result, bulkCalls };
  };

  it("取込の前に上書きの確認を出し、キャンセルなら取り込まない", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result, bulkCalls } = setup();

    await act(async () => {
      await result.current.handleImportCsv(csvFile());
    });

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("上書きされます"));
    expect(bulkCalls()).toHaveLength(0);
  });

  it("確認で続けると取り込む", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { result, bulkCalls } = setup();

    await act(async () => {
      await result.current.handleImportCsv(csvFile());
    });

    expect(bulkCalls()).toHaveLength(1);
  });
});

// 新規要望(2026-10-19): 過去の発注を複写して新規作成フォームを開く
describe("usePurchaseOrderOperations: 発注の複写", () => {
  const source = {
    id: "PO-1",
    title: "元の発注",
    partnerId: "SUP-1",
    requestId: "PR-1",
    orderDate: "2026-01-10",
    status: "APPROVED",
    projectId: "PJ-1",
    totalAmount: 1100,
    memo: "メモ",
    deliveryDate: "2026-02-01",
    deliveryPlace: "本社倉庫",
    paymentTerms: "月末締め翌月末払い",
    purchasePersonEmployeeNumber: "E-100",
    inputPersonEmployeeNumber: "E-200",
    isPaid: true,
    paidAt: "2026-01-20",
    attachments: [{ id: "ATT-1", fileName: "a.pdf", storageType: "R2" }],
    items: [
      {
        id: "OI-1",
        itemId: "ITEM-1",
        itemName: "部品A",
        inputType: "MASTER",
        quantity: 5,
        unitPrice: 200,
        purchaseRequestItemId: "PRI-1",
        salesOrderItemId: "SOI-1",
        requestedDeliveryDate: "2026-02-01",
        answeredDeliveryDate: "2026-02-05",
      },
    ],
  };

  const setup = (isPurchaseOrderWfEnabled: boolean) => {
    const fetchSpy = vi.fn(async (url: string) =>
      url.toString().includes("/api/purchase-orders/PO-1") ? json(source) : json([]),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() =>
      usePurchaseOrderOperations({
        canRead: true,
        isPurchaseOrderWfEnabled,
        currentUserEmployeeNumber: "E-999",
      }),
    );
    return { result };
  };

  it("引き継がない項目を外して新規作成フォームを開く", async () => {
    const { result } = setup(false);

    await act(async () => {
      await result.current.handleCopyToNewForm({ id: "PO-1" } as never);
    });

    const r = result.current;
    expect(r.viewMode).toBe("FORM");
    expect(r.editingId).toBeNull();
    expect(r.title).toBe("元の発注(コピー)");
    expect(r.partnerId).toBe("SUP-1");
    expect(r.projectId).toBe("PJ-1");
    expect(r.deliveryPlace).toBe("本社倉庫");
    expect(r.paymentTerms).toBe("月末締め翌月末払い");
    expect(r.purchasePersonEmployeeNumber).toBe("E-100");
    // 引き継がない項目
    expect(r.requestId).toBeNull();
    expect(r.orderDate).not.toBe("2026-01-10");
    expect(r.inputPersonEmployeeNumber).toBe("E-999");
    expect(r.isPaid).toBe(false);
    expect(r.paidAt).toBe("");
    expect(r.deliveryDate).toBe("");
    expect(r.attachments).toEqual([]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      id: undefined,
      itemId: "ITEM-1",
      quantity: 5,
      unitPrice: 200,
      purchaseRequestItemId: null,
      salesOrderItemId: null,
      requestedDeliveryDate: null,
      answeredDeliveryDate: null,
    });
  });

  it("承認機能が有効な場合は複写しない", async () => {
    const { result } = setup(true);

    await act(async () => {
      await result.current.handleCopyToNewForm({ id: "PO-1" } as never);
    });

    expect(result.current.viewMode).toBe("LIST");
    expect(result.current.error).toContain("購買申請から発注を作成");
  });
});

// REQ-008: 保存した後に、仕入と同じ確認のダイアログ(番号・件名・仕入先・合計)を出す
describe("usePurchaseOrderOperations: REQ-008 保存した後の確認", () => {
  it("新規の保存に成功すると、番号・件名・仕入先の名前を要約に入れる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = url.toString();
        if (u.includes("/api/purchase-orders/register")) return json({ id: "PO-NEW" });
        if (u.includes("/api/partners")) return json([{ id: "SUP-1", name: "部品商事" }]);
        if (u.includes("/api/purchase-orders/PO-NEW")) return json({ id: "PO-NEW", items: [] });
        return json([]);
      }),
    );
    const { result } = renderHook(() => usePurchaseOrderOperations({ canRead: true, isPurchaseOrderWfEnabled: false }));
    act(() => {
      result.current.setTitle("部品の発注");
      result.current.setPartnerId("SUP-1");
      result.current.addItemRow();
    });
    act(() => {
      result.current.updateItemRow(result.current.items.length - 1, { itemId: "ITEM-1", quantity: 1, unitPrice: 100 });
    });
    await act(async () => {
      await result.current.handleSubmit();
    });
    expect(result.current.savedSummary).toMatchObject({ id: "PO-NEW", title: "部品の発注", partnerName: "部品商事" });
  });
});

// PERF-13: 発注で品目を選ぶと、選んだ行の単位・税区分を既定にし、仕入先の仕入単価を取り直す
describe("usePurchaseOrderOperations: PERF-13 品目を選ぶと既定値を入れる", () => {
  it("品目の行の単位・税区分を選んだ品目から入れ、仕入単価を仕入先について取り直す", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.toString().includes("/api/product-prices")) return json([{ unitPrice: 250 }]);
      return json([]);
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => usePurchaseOrderOperations({ canRead: true, isPurchaseOrderWfEnabled: false }));

    act(() => {
      result.current.setPartnerId("SUP-1");
      result.current.addItemRow();
    });
    await act(async () => {
      await result.current.onItemMasterSelect(0, { id: "ITEM-1", name: "部品", baseUnitCode: "PCS", taxCategoryCode: "T10" } as never);
    });

    expect(result.current.items[0]).toMatchObject({ itemId: "ITEM-1", unitCode: "PCS", taxCategoryCode: "T10", unitPrice: 250 });
    expect(fetchSpy.mock.calls.map((c) => String(c[0]))).toContain(
      "/api/product-prices?partnerId=SUP-1&itemId=ITEM-1&quantity=1&priceType=PURCHASE",
    );
    vi.unstubAllGlobals();
  });
});

// 申請部門(複数部門所属時の承認ルート用): 承認申請のボディに申請部署を含める(購買申請・見積と同じ)
describe("usePurchaseOrderOperations: 承認申請の申請部署", () => {
  const draft = {
    id: "PO-1",
    title: "下書きの発注",
    partnerId: "SUP-1",
    orderDate: "2026-01-10",
    status: "DRAFT",
    totalAmount: 1000,
    items: [],
    attachments: [],
  };
  const departments = [
    { surrogateId: "dept-a", id: "D001", name: "資材部" },
    { surrogateId: "dept-b", id: "D002", name: "総務部" },
  ];

  const setup = (applicantDepartments?: typeof departments) => {
    const submitBodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = url.toString();
        if (u.includes("/submit-for-approval")) {
          submitBodies.push(JSON.parse(init?.body as string));
          return json({ message: "承認を申請しました" });
        }
        if (u.includes("/api/purchase-orders/PO-1")) return json(draft);
        return json([]);
      }),
    );
    const { result } = renderHook(() =>
      usePurchaseOrderOperations({ canRead: true, isPurchaseOrderWfEnabled: true, applicantDepartments }),
    );
    return { result, submitBodies };
  };

  it("既定は所属部門の先頭を申請部署として送り、選び直した部署に変わる", async () => {
    const { result, submitBodies } = setup(departments);
    expect(result.current.applicantDepartmentSurrogateId).toBe("dept-a");

    await act(async () => {
      await result.current.handleSelectEdit({ id: "PO-1" } as never);
    });
    await act(async () => {
      await result.current.handleSubmitForApproval();
    });
    expect(submitBodies[0]).toEqual({ applicantDepartmentSurrogateId: "dept-a" });

    // 承認申請の後は画面を一覧へ戻すため、同じ発注をもう一度開いてから部署を選び直す
    await act(async () => {
      await result.current.handleSelectEdit({ id: "PO-1" } as never);
    });
    act(() => {
      result.current.setApplicantDepartmentSurrogateId("dept-b");
    });
    await act(async () => {
      await result.current.handleSubmitForApproval();
    });
    expect(submitBodies[1]).toEqual({ applicantDepartmentSurrogateId: "dept-b" });
  });

  it("所属部門が無い時は申請部署をnullで送る", async () => {
    const { result, submitBodies } = setup();
    await act(async () => {
      await result.current.handleSelectEdit({ id: "PO-1" } as never);
    });
    await act(async () => {
      await result.current.handleSubmitForApproval();
    });
    expect(submitBodies[0]).toEqual({ applicantDepartmentSurrogateId: null });
  });
});
