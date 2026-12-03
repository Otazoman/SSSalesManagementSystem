import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { DisposalModal } from "./DisposalModal";
import type { StockRecord, DisposalRecord } from "../_types";

// TSK-019: DisposalModal のテスト(廃棄数量の検証・送信先URL/メソッド・承認申請時の文言・申請部門の初期値・修正再申請)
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
  qualityStatus: "DAMAGED",
  quantity: 5,
  updatedAt: "2026-11-01T00:00:00.000Z",
};

const disposalRecord: DisposalRecord = { currentApprovalLayer: 1, approvalFlowId: null,
  id: "DSP-1",
  itemId: "ITEM-2",
  warehouseId: "WH-1",
  locationId: "LOC-2",
  lotNumber: "LOT-9",
  accountCode: "ACC-2",
  qualityStatus: "QUARANTINE",
  quantity: 4,
  status: "REJECTED",
  memo: "期限切れ",
  createdBy: "E001",
  createdAt: "2026-11-20T00:00:00.000Z",
};

const departments = [
  { surrogateId: "D-SUR-1", id: "D1", name: "営業部" },
  { surrogateId: "D-SUR-2", id: "D2", name: "管理部" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DisposalModal", () => {
  it("新規作成モードでは対象・品質区分・残数を表示する", () => {
    render(
      <DisposalModal stock={stock} isDisposalWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    expect(screen.getByText("🗑️ 廃棄決定")).toBeTruthy();
    expect(screen.getByText("ボルトA")).toBeTruthy();
    expect(screen.getByText("🔴 破損品")).toBeTruthy();
    expect(screen.getByText(/残数: 5/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "廃棄を確定" })).toBeTruthy();
  });

  it("数量が空・0以下ならAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <DisposalModal stock={stock} isDisposalWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "廃棄を確定" }));
    expect(await screen.findByText("数量は0より大きい数値で入力してください")).toBeTruthy();

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: "廃棄を確定" }));
    expect(await screen.findByText("数量は0より大きい数値で入力してください")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("在庫残数を超える数量はAPIを呼ばずにエラーを出す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <DisposalModal stock={stock} isDisposalWfEnabled={false} onClose={() => {}} onSuccess={() => {}} />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "廃棄を確定" }));
    expect(await screen.findByText("在庫残数(5)を超えています")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("有効な数量なら登録APIへ送り、成功時に onSuccess と onClose を呼ぶ", async () => {
    const fetchMock = vi.fn(async () => json({ message: "廃棄を登録しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    const onClose = vi.fn();
    render(
      <DisposalModal stock={stock} isDisposalWfEnabled={false} onClose={onClose} onSuccess={onSuccess} />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2.5" } });
    fireEvent.change(screen.getByPlaceholderText("例: 品質保持期限切れのため"), {
      target: { value: "  期限切れ  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "廃棄を確定" }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("廃棄を登録しました"));
    expect(onClose).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-disposals/register");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      itemId: "ITEM-1",
      warehouseId: "WH-1",
      locationId: "LOC-1",
      lotNumber: "NONE",
      accountCode: "ACC-1",
      qualityStatus: "DAMAGED",
      quantity: 2.5,
      memo: "期限切れ",
      applicantDepartmentSurrogateId: null,
    });
  });

  it("APIのエラーmessageを表示し、onSuccessは呼ばない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "承認ルートが未設定です" }, 400)));
    const onSuccess = vi.fn();
    render(
      <DisposalModal stock={stock} isDisposalWfEnabled={false} onClose={() => {}} onSuccess={onSuccess} />,
    );
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "廃棄を確定" }));
    expect(await screen.findByText("承認ルートが未設定です")).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("承認ワークフロー有効時は承認申請の文言にし、所属部門の先頭を申請部門の初期値にする", async () => {
    const fetchMock = vi.fn(async () => json({ message: "申請しました" }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <DisposalModal
        stock={stock}
        isDisposalWfEnabled={true}
        departments={departments}
        onClose={() => {}}
        onSuccess={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "✨ 承認を申請する" })).toBeTruthy();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "✨ 承認を申請する" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body)).applicantDepartmentSurrogateId).toBe("D-SUR-1");
  });

  it("修正再申請モードでは編集元の値を初期表示し、PUTで廃棄IDのURLへ送る", async () => {
    const fetchMock = vi.fn(async () => json({ message: "再申請しました" }));
    vi.stubGlobal("fetch", fetchMock);
    const onSuccess = vi.fn();
    render(
      <DisposalModal
        editTarget={{ disposalId: "DSP-1", record: disposalRecord }}
        isDisposalWfEnabled={true}
        onClose={() => {}}
        onSuccess={onSuccess}
      />,
    );
    expect(screen.getByText("✏️ 廃棄の修正・再申請")).toBeTruthy();
    expect(screen.getByRole("button", { name: "✏️ 修正して再申請する" })).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("4");
    expect(screen.getByDisplayValue("期限切れ")).toBeTruthy();
    // 修正モードでは残数は出さない
    expect(screen.queryByText(/残数/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "✏️ 修正して再申請する" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("再申請しました"));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/stock-disposals/DSP-1");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toMatchObject({
      itemId: "ITEM-2",
      locationId: "LOC-2",
      lotNumber: "LOT-9",
      qualityStatus: "QUARANTINE",
      quantity: 4,
      memo: "期限切れ",
    });
  });
});
