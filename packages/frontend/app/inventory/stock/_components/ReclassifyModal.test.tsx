import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReclassifyModal, type ReclassificationEditTarget } from "./ReclassifyModal";
import type { StockRecord, ReclassificationRecord } from "../_types";

// TSK-019: ReclassifyModal のテスト(変更先の選択肢・数量の検証・送信先URL/メソッド・承認申請時の文言・修正再申請モード)
type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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

const reclassification: ReclassificationRecord = { currentApprovalLayer: 1, approvalFlowId: null,
  id: "RC-1",
  itemId: "ITEM-2",
  warehouseId: "WH-1",
  locationId: "LOC-2",
  lotNumber: "LOT-9",
  accountCode: "ACC-2",
  fromQualityStatus: "NORMAL",
  toQualityStatus: "QUARANTINE",
  quantity: 4,
  status: "REJECTED",
  memo: "前回メモ",
  createdBy: "E001",
  createdAt: "2026-11-20T00:00:00.000Z",
};

function setQuantity(value: string) {
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value } });
}

describe("ReclassifyModal", () => {
  it("新規作成モードでは対象・変更元の品質区分と在庫残数を表示する", () => {
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    expect(screen.getByText("🔴 品質区分変更")).toBeTruthy();
    expect(screen.getByText("ボルトA")).toBeTruthy();
    expect(screen.getByText("🟢 良品")).toBeTruthy();
    expect(screen.getByText(/残数: 10/)).toBeTruthy();
  });

  it("変更先の選択肢は変更元の品質区分を除く(良品なら破損品・検品待ち)", () => {
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    const labels = Array.from(select.options).map((o) => o.textContent);
    expect(labels).toEqual(["🔴 破損品", "🟡 検品待ち"]);
    // 初期値は先頭の選択肢(破損品)
    expect(select.value).toBe("DAMAGED");
  });

  it("数量が空・0以下、または在庫残数を超える場合はAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "品質区分変更を確定" }));
    expect(await screen.findByText("数量は0より大きい数値で入力してください")).toBeTruthy();

    setQuantity("11");
    fireEvent.click(screen.getByRole("button", { name: "品質区分変更を確定" }));
    expect(await screen.findByText("変更元の在庫残数(10)を超えています")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("有効な入力で新規登録APIを POST し、成功メッセージを通知してモーダルを閉じる", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json({ message: "品質区分変更を登録しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={false} onClose={onClose} onSuccess={onSuccess} />,
    );
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "QUARANTINE" } });
    setQuantity("3");
    fireEvent.click(screen.getByRole("button", { name: "品質区分変更を確定" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("品質区分変更を登録しました"));
    expect(onClose).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-reclassifications/register");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      itemId: "ITEM-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      fromQualityStatus: "NORMAL",
      toQualityStatus: "QUARANTINE",
      quantity: 3,
    });
  });

  it("承認ワークフロー有効時はボタン文言が承認申請になる", () => {
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={true} onClose={() => {}} onSuccess={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeTruthy();
  });

  it("修正して再申請モードでは既存値を初期表示し、PUTで対象の申請IDへ送る", async () => {
    const fetchMock = vi.fn<FetchFn>(async () => json({ message: "再申請しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const editTarget: ReclassificationEditTarget = { reclassificationId: "RC-1", record: reclassification };
    const onSuccess = vi.fn();
    render(
      <ReclassifyModal editTarget={editTarget} isDamageWfEnabled={true} onClose={() => {}} onSuccess={onSuccess} />,
    );
    expect(screen.getByText("✏️ 品質区分変更の修正・再申請")).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("4");
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("QUARANTINE");

    fireEvent.click(screen.getByRole("button", { name: "✏️ 修正して再申請する" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("再申請しました"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-reclassifications/RC-1");
    expect(init.method).toBe("PUT");
  });

  it("APIがエラーを返したらそのmessageを表示し、onSuccessは呼ばない", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchFn>(async () => json({ message: "在庫が不足しています" }, 400)));
    const onSuccess = vi.fn();
    render(
      <ReclassifyModal stock={stock} isDamageWfEnabled={false} onClose={() => {}} onSuccess={onSuccess} />,
    );
    setQuantity("1");
    fireEvent.click(screen.getByRole("button", { name: "品質区分変更を確定" }));
    expect(await screen.findByText("在庫が不足しています")).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
