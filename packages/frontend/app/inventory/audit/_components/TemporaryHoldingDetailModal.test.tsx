import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { TemporaryHoldingDetailModal } from "./TemporaryHoldingDetailModal";
import type { TemporaryHoldingDetail } from "../_types/temporary-holdings";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: TemporaryHoldingDetailModal のテスト(詳細の表示・更新権限による払出/調整フォームの出し分け・払出と調整の送信内容・承認待ちによる操作の抑止・削除の可否)
// 在庫へ移す節(MoveToStockSection)と明細選択(HoldingLinePickerModal)は差し替え、本体の組み立てと送信を確かめる
vi.mock("./MoveToStockSection", () => ({ MoveToStockSection: () => null }));
vi.mock("./holding-line-pickers", () => ({ HoldingLinePickerModal: () => null }));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function holding(overrides: Partial<TemporaryHoldingDetail> = {}): TemporaryHoldingDetail {
  return {
    id: "H1",
    category: "OWN",
    itemName: "ボルトA",
    spec: "M8",
    quantity: 5,
    pendingQuantity: 0,
    unitName: "個",
    warehouseId: "WH-1",
    locationId: "LOC-1",
    sourceType: "PURCHASE_ORDER",
    sourceId: "PO-1",
    sourceItemId: null,
    partnerId: null,
    receivedDate: "2026-11-01",
    plannedReleaseDate: null,
    status: "HOLDING",
    createdBy: "EMP001",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedBy: "EMP001",
    updatedAt: "2026-11-01T00:00:00.000Z",
    movements: [
      { createdAt: "2026-11-15T00:00:00.000Z", updatedBy: "EMP001", updatedAt: "2026-11-15T00:00:00.000Z",
        id: "M1",
        holdingId: "H1",
        movementType: "RECEIVE",
        quantity: 5,
        movementDate: "2026-11-01T00:00:00.000Z",
        memo: null,
        sourceType: null,
        sourceId: null,
        sourceItemId: null,
        approvalStatus: "CONFIRMED",
        createdBy: "E001",
      },
    ],
    ...overrides,
  };
}

function field(label: string) {
  const labels = Array.from(document.querySelectorAll("label")).filter(
    (l) => l.textContent!.replace(/[\s*]/g, "") === label,
  );
  expect(labels).toHaveLength(1);
  return labels[0].parentElement!.querySelector("input, select, textarea") as HTMLElement;
}

function renderModal(props: Partial<Parameters<typeof TemporaryHoldingDetailModal>[0]> = {}) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  render(
    <TemporaryHoldingDetailModal
      holdingId="H1"
      canUpdate={true}
      canDelete={false}
      releaseTarget={null}
      warehouseName={(id) => (id === "WH-1" ? "本社倉庫" : "")}
      partnerName={() => ""}
      onClose={onClose}
      onChanged={onChanged}
      {...props}
    />,
  );
  return { onClose, onChanged };
}

// 「払い出す」は切替ボタンと送信ボタンの両方に付くため、送信ボタン(後ろ側)を取る
function releaseSubmit() {
  const buttons = screen.getAllByRole("button", { name: "払い出す" });
  return buttons[buttons.length - 1] as HTMLButtonElement;
}

describe("TemporaryHoldingDetailModal", () => {
  it("取得した一時保管の内容(品名・数量・保管場所・状態)と履歴を表示する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(holding())));
    renderModal();
    expect(await screen.findByText("ボルトA(M8)")).toBeTruthy();
    expect(screen.getByText("自社品")).toBeTruthy();
    expect(screen.getByText("5 個")).toBeTruthy();
    expect(screen.getByText("本社倉庫 / LOC-1")).toBeTruthy();
    expect(screen.getByText("保管中")).toBeTruthy();
    expect(screen.getByText("+5")).toBeTruthy();
  });

  it("更新権限が無いと払出・調整のフォームを出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(holding())));
    renderModal({ canUpdate: false });
    await screen.findByText("ボルトA(M8)");
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("払出は数量・払出日を入れると送信でき、release へ送って onChanged を呼ぶ", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return json({ message: "払い出しました" });
      return json(holding());
    });
    vi.stubGlobal("fetch", fetchMock);
    const { onChanged } = renderModal();
    await screen.findByText("ボルトA(M8)");

    expect(releaseSubmit().disabled).toBe(true);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } });
    expect(releaseSubmit().disabled).toBe(false);

    fireEvent.click(releaseSubmit());
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("払い出しました"));
    const postCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
    expect(String(postCall?.[0])).toBe("/api/temporary-holdings/H1/release");
    expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toMatchObject({
      quantity: 2,
      salesOrderId: null,
      salesOrderItemId: null,
    });
  });

  it("数量の調整は理由が無いと送信できず、送信先は adjust になる", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return json({ message: "調整しました" });
      return json(holding());
    });
    vi.stubGlobal("fetch", fetchMock);
    const { onChanged } = renderModal();
    await screen.findByText("ボルトA(M8)");

    fireEvent.click(screen.getByRole("button", { name: "数量を調整する" }));
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "-1" } });
    const submit = screen.getByRole("button", { name: "調整する" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.change(field("調整の理由"), { target: { value: "数え間違い" } });
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("調整しました"));
    const postCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
    expect(String(postCall?.[0])).toBe("/api/temporary-holdings/H1/adjust");
    expect(JSON.parse(String((postCall?.[1] as RequestInit).body))).toMatchObject({ quantity: -1, memo: "数え間違い" });
  });

  it("在庫へ移す入庫が承認待ちの間は払出フォームを出さず、承認待ちの案内を出す", async () => {
    const pending = holding({
      movements: [
        { createdAt: "2026-11-15T00:00:00.000Z", updatedBy: "EMP001", updatedAt: "2026-11-15T00:00:00.000Z",
          id: "M2",
          holdingId: "H1",
          movementType: "MOVE_TO_STOCK",
          quantity: -2,
          movementDate: "2026-11-10T00:00:00.000Z",
          memo: null,
          sourceType: null,
          sourceId: null,
          sourceItemId: null,
          approvalStatus: "PENDING",
          createdBy: "E001",
        },
      ],
    });
    vi.stubGlobal("fetch", vi.fn(async () => json(pending)));
    renderModal();
    expect(await screen.findByText(/在庫へ移す入庫の承認待ちです/)).toBeTruthy();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByText("🟡 承認待ち")).toBeTruthy();
  });

  it("確定済みの履歴がある間は削除ボタンを出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(holding())));
    renderModal({ canDelete: true });
    await screen.findByText("ボルトA(M8)");
    expect(screen.queryByRole("button", { name: "この一時保管を削除する" })).toBeNull();
  });

  it("全ての履歴が差戻しなら削除でき、押すと DELETE して閉じる", async () => {
    const remanded = holding({
      movements: [
        { createdAt: "2026-11-15T00:00:00.000Z", updatedBy: "EMP001", updatedAt: "2026-11-15T00:00:00.000Z",
          id: "M1",
          holdingId: "H1",
          movementType: "RECEIVE",
          quantity: 5,
          movementDate: "2026-11-01T00:00:00.000Z",
          memo: null,
          sourceType: null,
          sourceId: null,
          sourceItemId: null,
          approvalStatus: "REMANDED",
          createdBy: "E001",
        },
      ],
    });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "DELETE") return json({ message: "削除しました" });
      return json(remanded);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { onClose, onChanged } = renderModal({ canDelete: true });
    fireEvent.click(await screen.findByRole("button", { name: "この一時保管を削除する" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onChanged).toHaveBeenCalledWith("削除しました");
    const deleteCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "DELETE");
    expect(String(deleteCall?.[0])).toBe("/api/temporary-holdings/H1");
  });

  it("詳細の取得に失敗するとエラーを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "一時保管が見つかりません" }, 404)));
    renderModal();
    expect(await screen.findByText("一時保管が見つかりません")).toBeTruthy();
  });
});
