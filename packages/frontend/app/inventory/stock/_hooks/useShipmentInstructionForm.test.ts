import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useShipmentInstructionForm, type ShipmentInstructionEditTarget } from "./useShipmentInstructionForm";

// TSK-019: useShipmentInstructionForm のテスト(得意先候補の絞り込み・明細追加の検証・未入力時の送信エラー・新規登録と修正再申請の送信先・受注からの候補(直送・残0を除外))
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const products = [
  { id: "ITEM-1", name: "ボルトA", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" },
  { id: "ITEM-2", name: "ナットB", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" },
];
const partners = [
  { id: "P-CUST", name: "得意先A", type: "CUSTOMER" },
  { id: "P-BOTH", name: "双方B", type: "BOTH" },
  { id: "P-SUP", name: "仕入先C", type: "SUPPLIER" },
];

function routeFetch(submitResponse?: Response, progress: unknown[] = []) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST" || init?.method === "PUT") return submitResponse ?? json({ message: "出荷指示を作成しました" });
    if (url.startsWith("/api/warehouses")) return json([{ id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" }]);
    if (url.startsWith("/api/partners")) return json(partners);
    if (url.startsWith("/api/products")) return json(products);
    if (url.includes("/shipment-progress")) return json(progress);
    return json([]);
  });
}

async function renderLoaded(
  editTarget: ShipmentInstructionEditTarget | null = null,
  fromSalesOrderId: string | null = null,
) {
  const onSuccess = vi.fn();
  const hook = renderHook(() =>
    useShipmentInstructionForm(onSuccess, editTarget, null, fromSalesOrderId),
  );
  await waitFor(() => expect(hook.result.current.products).toHaveLength(2));
  return { ...hook, onSuccess };
}

describe("useShipmentInstructionForm", () => {
  it("得意先の候補は CUSTOMER と BOTH だけに絞る", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();
    expect(result.current.partners.map((p) => p.id)).toEqual(["P-CUST", "P-BOTH"]);
  });

  it("品目と数量を入れずに明細を追加するとエラーを出し、明細は増えない", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();
    act(() => result.current.addLine());
    expect(result.current.error).toBe("品目を選択してください");

    act(() => result.current.setSelectedProduct(products[0]));
    act(() => result.current.setQuantity("0"));
    act(() => result.current.addLine());
    expect(result.current.error).toBe("数量は0より大きい値を入力してください");
    expect(result.current.lines).toEqual([]);
  });

  it("正しく追加すると明細に入り、入力欄は空に戻る(ロットは未入力なら NONE)", async () => {
    vi.stubGlobal("fetch", routeFetch());
    const { result } = await renderLoaded();
    act(() => result.current.setSelectedProduct(products[1]));
    act(() => result.current.setQuantity("5"));
    act(() => result.current.addLine());
    expect(result.current.lines).toHaveLength(1);
    expect(result.current.lines[0]).toMatchObject({ itemId: "ITEM-2", itemName: "ナットB", lotNumber: "NONE", instructedQuantity: 5 });
    expect(result.current.selectedProduct).toBeNull();
    expect(result.current.quantity).toBe("");
  });

  it("得意先・倉庫・明細が無いまま送信するとAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded();
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("得意先を選択してください");

    act(() => result.current.setPartnerId("P-CUST"));
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("倉庫を選択してください");

    act(() => result.current.setWarehouseId("WH-1"));
    await act(async () => {
      await result.current.submit();
    });
    expect(result.current.error).toBe("明細を1件以上追加してください");
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === "POST")).toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("新規登録は register へPOSTし、成功後に明細を空に戻して onSuccess を呼ぶ", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded();
    act(() => {
      result.current.setPartnerId("P-CUST");
      result.current.setWarehouseId("WH-1");
      result.current.setSelectedProduct(products[0]);
      result.current.setQuantity("3");
    });
    act(() => result.current.addLine());
    await act(async () => {
      await result.current.submit();
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("出荷指示を作成しました"));
    const postCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
    expect(String(postCall?.[0])).toBe("/api/shipment-instructions/register");
    const body = JSON.parse(String((postCall?.[1] as RequestInit).body));
    expect(body).toMatchObject({
      partnerId: "P-CUST",
      warehouseId: "WH-1",
      items: [{ itemId: "ITEM-1", lotNumber: "NONE", instructedQuantity: 3 }],
    });
    expect(result.current.lines).toEqual([]);
    expect(result.current.partnerId).toBe("");
  });

  it("受注からの候補は残数量があり直送でない明細だけになり、選ぶと明細に受注明細IDを付けて追加する", async () => {
    vi.stubGlobal(
      "fetch",
      routeFetch(undefined, [
        { salesOrderItemId: "SOI-1", itemId: "ITEM-1", itemName: "ボルトA", remainingQuantity: 4 },
        { salesOrderItemId: "SOI-2", itemId: "ITEM-2", itemName: "ナットB", remainingQuantity: 0 },
        { salesOrderItemId: "SOI-3", itemId: "ITEM-2", itemName: "ナットB", remainingQuantity: 2, isDirectShipment: true },
      ]),
    );
    const { result } = await renderLoaded(null, "SO-1");
    await waitFor(() => expect(result.current.orderSuggestions).toHaveLength(1));
    expect(result.current.orderSuggestions[0]).toMatchObject({ salesOrderItemId: "SOI-1", remainingQuantity: 4 });

    act(() => result.current.applyOrderSuggestion(result.current.orderSuggestions[0]));
    expect(result.current.lines[0]).toMatchObject({ itemId: "ITEM-1", instructedQuantity: 4, salesOrderItemId: "SOI-1" });
  });

  it("修正再申請(editTarget)では PUT で headerId のURLへ送る", async () => {
    const fetchMock = routeFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { result, onSuccess } = await renderLoaded({
      headerId: "SI-9",
      partnerId: "P-CUST",
      warehouseId: "WH-1",
      instructedShipDate: "2026-12-05T00:00:00.000Z",
      memo: "前回",
      items: [
        {
          id: "I1",
          instructionHeaderId: "SI-9",
          itemId: "ITEM-1",
          salesOrderItemId: null,
          lotNumber: "NONE",
          instructedQuantity: 2,
          accountCode: "ACC-1",
          memo: null,
          fulfilledQuantity: 0,
          remainingQuantity: 2,
        },
      ],
    });
    await waitFor(() => expect(result.current.lines).toHaveLength(1));
    expect(result.current.instructedShipDate).toBe("2026-12-05");
    expect(result.current.memo).toBe("前回");

    await act(async () => {
      await result.current.submit();
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    const putCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "PUT");
    expect(String(putCall?.[0])).toBe("/api/shipment-instructions/SI-9");
  });
});
