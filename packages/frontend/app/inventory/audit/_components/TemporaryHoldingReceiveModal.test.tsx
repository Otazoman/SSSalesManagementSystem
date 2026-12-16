import { describe, it, expect, vi, afterEach } from "vitest";
import type React from "react";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { TemporaryHoldingReceiveModal } from "./TemporaryHoldingReceiveModal";

// TSK-019: TemporaryHoldingReceiveModal のテスト(受入の必須項目による登録ボタンの有効化・預り品の取引先必須・送信内容・発注明細からの引き継ぎ)
// 取引先の候補欄は SWR を使うため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: SwrTestWrapper });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const warehouses = [{ id: "WH-1", name: "本社倉庫" }];
// PERF-13: 取引先は全件を読まず、候補検索(keyword)と id(by-ids)で1件ずつ引く
const partnerRow = { id: "P-1", name: "取引先A", type: "CUSTOMER", status: "active" };

function partnerFetch(url: string) {
  if (url.startsWith("/api/partners?")) {
    return json({ data: [partnerRow], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } });
  }
  if (url.startsWith("/api/partners/by-ids")) return json([partnerRow]);
  return json([]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// FormField の label は input と紐付いていないため、ラベルの親要素の入力欄を探す
function field(label: string) {
  const labels = Array.from(document.querySelectorAll("label")).filter(
    (l) => l.textContent!.replace(/[\s*]/g, "") === label,
  );
  expect(labels).toHaveLength(1);
  return labels[0].parentElement!.querySelector("input, select, textarea") as HTMLElement;
}

function submitButton() {
  return screen.getByRole("button", { name: "受け入れる" }) as HTMLButtonElement;
}

describe("TemporaryHoldingReceiveModal", () => {
  it("必須項目が揃うまで受け入れボタンは押せない", () => {
    render(
      <TemporaryHoldingReceiveModal
        warehouses={warehouses}
        source={null}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(submitButton().disabled).toBe(true);

    fireEvent.change(field("品名"), { target: { value: "  " } });
    fireEvent.change(field("数量"), { target: { value: "3" } });
    fireEvent.change(field("倉庫"), { target: { value: "WH-1" } });
    // 品名が空白だけなので、まだ押せない
    expect(submitButton().disabled).toBe(true);

    fireEvent.change(field("品名"), { target: { value: "ボルトA" } });
    expect(submitButton().disabled).toBe(false);

    fireEvent.change(field("数量"), { target: { value: "0" } });
    expect(submitButton().disabled).toBe(true);
  });

  it("預り品では取引先が無いと受け入れられない", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => partnerFetch(String(input))));
    render(
      <TemporaryHoldingReceiveModal
        warehouses={warehouses}
        source={null}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    fireEvent.change(field("品名"), { target: { value: "預かり部品" } });
    fireEvent.change(field("数量"), { target: { value: "2" } });
    fireEvent.change(field("倉庫"), { target: { value: "WH-1" } });
    expect(submitButton().disabled).toBe(false);

    fireEvent.change(field("区分"), { target: { value: "CUSTODY" } });
    expect(submitButton().disabled).toBe(true);
    expect(screen.getByText("預り品は預け主の取引先が必須です")).toBeTruthy();

    const partnerInput = field("取引先");
    fireEvent.focus(partnerInput);
    fireEvent.change(partnerInput, { target: { value: "取引先" } });
    fireEvent.click(await screen.findByRole("option", { name: /取引先A/ }));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
  });

  it("入力内容を受入APIへ送り、成功時に onSaved を呼ぶ", async () => {
    const fetchMock = vi.fn(async () => json({ message: "受け入れました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(
      <TemporaryHoldingReceiveModal
        warehouses={warehouses}
        source={null}
        onClose={() => {}}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(field("品名"), { target: { value: "ボルトA" } });
    fireEvent.change(field("数量"), { target: { value: "3" } });
    fireEvent.change(field("倉庫"), { target: { value: "WH-1" } });
    fireEvent.change(screen.getByPlaceholderText("例: 個"), { target: { value: "個" } });
    fireEvent.click(submitButton());

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("受け入れました"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/temporary-holdings/receive");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      category: "OWN",
      itemName: "ボルトA",
      spec: null,
      quantity: 3,
      unitName: "個",
      warehouseId: "WH-1",
      locationId: null,
      partnerId: null,
      plannedReleaseDate: null,
      purchaseOrderId: null,
      purchaseOrderItemId: null,
      memo: null,
    });
  });

  it("APIがエラーを返したら画面に表示し、onSavedは呼ばない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "保管場所が不正です" }, 400)));
    const onSaved = vi.fn();
    render(
      <TemporaryHoldingReceiveModal
        warehouses={warehouses}
        source={null}
        onClose={() => {}}
        onSaved={onSaved}
      />,
    );
    fireEvent.change(field("品名"), { target: { value: "ボルトA" } });
    fireEvent.change(field("数量"), { target: { value: "1" } });
    fireEvent.change(field("倉庫"), { target: { value: "WH-1" } });
    fireEvent.click(submitButton());
    expect(await screen.findByText("保管場所が不正です")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("発注の明細から開くと、品名・数量・取引先を発注から引き継ぎ、発注番号を送る", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/purchase-orders/PO-1") {
        return json({
          partnerId: "P-1",
          items: [{ id: "POI-1", itemName: "発注品X", quantity: 7 }],
        });
      }
      if (url === "/api/temporary-holdings/receive" && init?.method === "POST") {
        return json({ message: "ok" });
      }
      if (url.startsWith("/api/partners")) return partnerFetch(url);
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(
      <TemporaryHoldingReceiveModal
        warehouses={warehouses}
        source={{ purchaseOrderId: "PO-1", purchaseOrderItemId: "POI-1" }}
        onClose={() => {}}
        onSaved={onSaved}
      />,
    );
    await waitFor(() => expect((field("品名") as HTMLInputElement).value).toBe("発注品X"));
    expect((field("数量") as HTMLInputElement).value).toBe("7");
    await waitFor(() => expect((field("取引先") as HTMLInputElement).value).toBe("P-1 取引先A"));
    expect(screen.getByText(/発注\[PO-1\]の直接入力の明細から受け入れます/)).toBeTruthy();
    // 発注から選ぶボタンは出さない(発注の明細から開いているため)
    expect(screen.queryByRole("button", { name: /発注から選択/ })).toBeNull();

    fireEvent.change(field("倉庫"), { target: { value: "WH-1" } });
    fireEvent.click(submitButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const postCall = fetchMock.mock.calls.find((c) => String(c[0]) === "/api/temporary-holdings/receive");
    expect(JSON.parse(String((postCall![1] as RequestInit).body))).toMatchObject({
      itemName: "発注品X",
      quantity: 7,
      partnerId: "P-1",
      purchaseOrderId: "PO-1",
      purchaseOrderItemId: "POI-1",
    });
  });
});
