import { describe, it, expect, vi, afterEach } from "vitest";
import type React from "react";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { CreateStockTransferModal } from "./CreateStockTransferModal";
import type { StockRecord, WarehouseRecord } from "../../_types";
import { SwrTestWrapper } from "../../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../../_shared/hooks/master-row-batch";
import { byIdsBody } from "../../../_test-support/master-lookup-fixtures";

// 取引先・品目は全件を読まず、候補検索(keyword)と id(by-ids)で引く(PERF-13)
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: SwrTestWrapper });

// TSK-019: CreateStockTransferModal のテスト(移動元が自社の時の在庫からの明細追加・外部移動元の品目追加・数量の検証と送信内容・取得/登録の失敗表示)
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

const warehouses: WarehouseRecord[] = [
  { id: "WH-1", name: "本社倉庫", warehouseType: "INTERNAL", status: "ACTIVE" },
  { id: "WH-2", name: "支店倉庫", warehouseType: "INTERNAL", status: "ACTIVE" },
  { id: "EX-1", name: "外部倉庫", warehouseType: "EXTERNAL", status: "ACTIVE" },
];

const productRows = [{ id: "ITEM-1", name: "ボルトA", status: "active" }];

/** 品目の by-ids と候補検索は品目の行で返し、それ以外は body を返す */
function routed(body: unknown) {
  return vi.fn<FetchFn>(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/products/by-ids")) return json(byIdsBody(productRows, url));
    if (url.startsWith("/api/products?")) {
      return json({ data: productRows, pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } });
    }
    return json(body);
  });
}

const stocks: StockRecord[] = [
  {
    id: "S1",
    itemId: "ITEM-1",
    itemName: "ボルトA",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-1",
    locationName: "A-01",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    quantity: 5,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "S2",
    itemId: "ITEM-1",
    itemName: "ボルトA",
    warehouseId: "WH-1",
    warehouseName: "本社倉庫",
    locationId: "LOC-3",
    locationName: "C-01",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    quantity: 0,
    updatedAt: "2026-11-01T00:00:00.000Z",
  },
];

function renderModal(onSaved = vi.fn(), onClose = vi.fn()) {
  render(
    <CreateStockTransferModal warehouses={warehouses} onClose={onClose} onSaved={onSaved} />,
  );
  return { onSaved, onClose };
}

describe("CreateStockTransferModal", () => {
  it("移動元と移動先が揃って明細が無いうちは「出庫する」を押せない", () => {
    renderModal();
    expect(screen.getByText("🔁 倉庫間移動を作る")).toBeTruthy();
    expect((screen.getByRole("button", { name: "出庫する" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("移動先の候補から移動元の倉庫を除く", () => {
    renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "WH-1" } });
    const destinationOptions = Array.from((screen.getByLabelText("移動先の倉庫") as HTMLSelectElement).options).map(
      (o) => o.value,
    );
    expect(destinationOptions).not.toContain("WH-1");
    expect(destinationOptions).toContain("WH-2");
  });

  it("自社の移動元では在庫(数量0を除く)を出し、押すと明細に足して数量を在庫数で初期化する", async () => {
    const fetchMock = routed(stocks);
    vi.stubGlobal("fetch", fetchMock);
    renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "WH-1" } });

    expect(await screen.findByRole("button", { name: /A-01/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /C-01/ })).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/stocks?warehouseId=WH-1");

    fireEvent.click(await screen.findByRole("button", { name: /A-01/ }));
    expect(screen.getByText("(在庫 5)")).toBeTruthy();
    expect((await screen.findByLabelText("ボルトAの数量") as HTMLInputElement).value).toBe("5");
  });

  it("明細が揃えば送信できて、移動元・移動先・明細の内容で登録APIを呼び、完了メッセージを通知する", async () => {
    const fetchMock = vi.fn<FetchFn>(async (input) => {
      if (String(input).startsWith("/api/products/by-ids")) return json(byIdsBody(productRows, String(input)));
      if (String(input).startsWith("/api/stocks?")) return json(stocks);
      return json({ message: "倉庫間移動を作りました(TR-1)" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { onSaved } = renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "WH-1" } });
    fireEvent.change(screen.getByLabelText("移動先の倉庫"), { target: { value: "WH-2" } });
    fireEvent.click(await screen.findByRole("button", { name: /A-01/ }));

    const submit = screen.getByRole("button", { name: "出庫する" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("倉庫間移動を作りました(TR-1)"));
    const registerCall = fetchMock.mock.calls.find((c) => String(c[0]) === "/api/stock-transfers/register");
    expect(registerCall).toBeTruthy();
    const init = registerCall![1] as RequestInit;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      sourceWarehouseId: "WH-1",
      destinationWarehouseId: "WH-2",
      memo: null,
      items: [
        { itemId: "ITEM-1", locationId: "LOC-1", lotNumber: "NONE", qualityStatus: "NORMAL", quantity: 5 },
      ],
    });
  });

  it("在庫を超える数量は送信できない", async () => {
    vi.stubGlobal("fetch", routed(stocks));
    renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "WH-1" } });
    fireEvent.change(screen.getByLabelText("移動先の倉庫"), { target: { value: "WH-2" } });
    fireEvent.click(await screen.findByRole("button", { name: /A-01/ }));

    fireEvent.change(await screen.findByLabelText("ボルトAの数量"), { target: { value: "6" } });
    expect((screen.getByRole("button", { name: "出庫する" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("移動元が外部倉庫なら在庫一覧は出さず、品目と数量を入力する出荷指示になる", async () => {
    const fetchMock = routed([]);
    vi.stubGlobal("fetch", fetchMock);
    renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "EX-1" } });
    expect(screen.getByRole("button", { name: "出荷指示を作る" })).toBeTruthy();
    expect(screen.queryByText("移動元の在庫(押すと明細に足す)")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    const itemInput = screen.getByLabelText("品目");
    fireEvent.focus(itemInput);
    fireEvent.change(itemInput, { target: { value: "ボルト" } });
    fireEvent.click(await screen.findByRole("option", { name: /ボルトA/ }));
    fireEvent.click(screen.getByRole("button", { name: "明細に足す" }));
    const qty = await screen.findByLabelText("ボルトAの数量") as HTMLInputElement;
    expect(qty.value).toBe("");
    // 数量が空の明細は送れない
    fireEvent.change(screen.getByLabelText("移動先の倉庫"), { target: { value: "WH-1" } });
    expect((screen.getByRole("button", { name: "出荷指示を作る" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(qty, { target: { value: "3" } });
    expect((screen.getByRole("button", { name: "出荷指示を作る" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("登録に失敗したらそのメッセージを表示し、完了は通知しない", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).startsWith("/api/products/by-ids")) return json(byIdsBody(productRows, String(input)));
        if (String(input).startsWith("/api/stocks?")) return json(stocks);
        return json({ message: "在庫が足りません" }, 400);
      }),
    );
    const { onSaved } = renderModal();
    fireEvent.change(screen.getByLabelText("移動元の倉庫"), { target: { value: "WH-1" } });
    fireEvent.change(screen.getByLabelText("移動先の倉庫"), { target: { value: "WH-2" } });
    fireEvent.click(await screen.findByRole("button", { name: /A-01/ }));
    fireEvent.click(screen.getByRole("button", { name: "出庫する" }));

    expect(await screen.findByText("在庫が足りません")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
