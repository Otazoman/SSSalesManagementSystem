import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReturnModal } from "./ReturnModal";
import type { StockRecord, ReturnRecord } from "../_types";

// TSK-019: ReturnModal のテスト(返品数量の検証・送信先URL/メソッド・承認申請時のボタン文言・修正再申請モード)
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const stock: StockRecord = {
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
  quantity: 10,
  updatedAt: "2026-11-01T00:00:00.000Z",
};

const returnRecord: ReturnRecord = { approvalFlowId: null, currentApprovalLayer: 1,
  id: "RET-1",
  itemId: "ITEM-2",
  warehouseId: "WH-1",
  locationId: "LOC-2",
  lotNumber: "LOT-9",
  accountCode: "ACC-2",
  qualityStatus: "DAMAGED",
  direction: "INBOUND",
  quantity: 3,
  returnReason: "誤納品",
  returnDate: "2026-11-20T00:00:00.000Z",
  status: "REJECTED",
  memo: "前回メモ",
  createdBy: "E001",
  createdAt: "2026-11-20T00:00:00.000Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function setQuantity(value: string) {
  const input = screen.getByRole("spinbutton");
  fireEvent.change(input, { target: { value } });
}

describe("ReturnModal", () => {
  it("新規作成モードでは対象の品目・ロケーション・在庫残数を表示する", () => {
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    expect(screen.getByText("↩️ 返品登録")).toBeTruthy();
    expect(screen.getByText("ボルトA")).toBeTruthy();
    expect(screen.getByText(/在庫残数: 10/)).toBeTruthy();
    expect(screen.getByText("🟢 良品")).toBeTruthy();
  });

  it("数量が空または0以下ならAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    expect(await screen.findByText("数量は0より大きい数値で入力してください")).toBeTruthy();

    setQuantity("0");
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    expect(await screen.findByText("数量は0より大きい数値で入力してください")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("仕入先への返品(OUTBOUND)で在庫残数を超えるとエラーになりAPIを呼ばない", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    setQuantity("11");
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    expect(await screen.findByText("在庫残数(10)を超えています")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("得意先からの返品(INBOUND)は在庫残数を超えても上限チェックを受けない", async () => {
    const fetchMock = vi.fn(async () => json({ message: "返品を登録しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={onClose} onSuccess={onSuccess} />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "INBOUND" } });
    setQuantity("50");
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("返品を登録しました"));
    expect(onClose).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-returns/register");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      accountCode: "ACC-1",
      qualityStatus: "NORMAL",
      direction: "INBOUND",
      quantity: 50,
    });
    // 任意項目が空の時は送らない
    expect(body).not.toHaveProperty("returnReason");
    expect(body).not.toHaveProperty("memo");
  });

  it("返品日が空ならAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    setQuantity("1");
    fireEvent.change(screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    expect(await screen.findByText("返品日を指定してください")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("承認ワークフロー有効時はボタン文言が承認申請になる", () => {
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={true} onClose={() => {}} onSuccess={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeTruthy();
  });

  it("APIがエラーを返したらそのmessageを表示し、onSuccessは呼ばない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "在庫が不足しています" }, 400)));
    const onSuccess = vi.fn();
    render(
      <ReturnModal stock={stock} isReturnWfEnabled={false} onClose={() => {}} onSuccess={onSuccess} />,
    );
    setQuantity("1");
    fireEvent.click(screen.getByRole("button", { name: "返品を確定" }));
    expect(await screen.findByText("在庫が不足しています")).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("修正再申請モードでは編集元の値を初期表示し、PUTで返品IDのURLへ送る", async () => {
    const fetchMock = vi.fn(async () => json({ message: "再申請しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    render(
      <ReturnModal
        editTarget={{ returnId: "RET-1", record: returnRecord }}
        isReturnWfEnabled={true}
        onClose={() => {}}
        onSuccess={onSuccess}
      />,
    );
    expect(screen.getByText("✏️ 返品の修正・再申請")).toBeTruthy();
    expect(screen.getByRole("button", { name: "✏️ 修正して再申請する" })).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("3");
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("INBOUND");
    expect(screen.getByDisplayValue("誤納品")).toBeTruthy();
    expect(screen.getByDisplayValue("前回メモ")).toBeTruthy();
    // 修正モードでは在庫残数は出さない
    expect(screen.queryByText(/在庫残数/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "✏️ 修正して再申請する" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("再申請しました"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-returns/RET-1");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toMatchObject({
      itemId: "ITEM-2",
      locationId: "LOC-2",
      lotNumber: "LOT-9",
      qualityStatus: "DAMAGED",
      direction: "INBOUND",
      quantity: 3,
      returnReason: "誤納品",
      memo: "前回メモ",
    });
  });
});
