import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BulkShipmentPlanModal } from "./BulkShipmentPlanModal";

// TSK-019: BulkShipmentPlanModal のテスト(プレビューの件数と内容・要手動対応の表示と遷移・作成の押せる条件・作成の結果)

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: () => {} }),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const instructionPlan = {
  orderId: "SO-1",
  instruction: {
    warehouseName: "外部倉庫A",
    items: [{ salesOrderItemId: "I-1", itemId: "PRD-1", itemName: "品目A", quantity: 3 }],
  },
  shipment: null,
  manualItems: [],
};

const shipmentPlan = {
  orderId: "SO-2",
  instruction: null,
  shipment: {
    items: [{ salesOrderItemId: "I-2", itemId: "PRD-2", itemName: "", quantity: 2, locationId: "LOC-9" }],
  },
  manualItems: [
    { salesOrderItemId: "I-3", itemId: "PRD-3", itemName: "品目C", remainingQuantity: 5, reason: "INSUFFICIENT_STOCK" },
  ],
};

// 受注ごとの計算結果と作成の結果を、リクエストの内容で返す
function stubApi(plans: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse((init?.body as string) || "{}") as { orderIds: string[] };
    const orderId = body.orderIds[0];
    if (url.endsWith("/bulk-shipment-plan")) return json({ results: [plans[orderId]] });
    if (url.endsWith("/bulk-shipment-execute")) {
      return json({ results: [{ orderId, instruction: { status: "CREATED", headerId: "SI-1" }, shipment: null }] });
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderModal(orderIds: string[], onSuccess = vi.fn(), onClose = vi.fn()) {
  render(<BulkShipmentPlanModal orderIds={orderIds} onClose={onClose} onSuccess={onSuccess} />);
  return { onSuccess, onClose };
}

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
});

describe("BulkShipmentPlanModal: プレビュー", () => {
  it("作成予定の件数と、要手動対応の明細数を出す", async () => {
    stubApi({ "SO-1": instructionPlan, "SO-2": shipmentPlan });
    renderModal(["SO-1", "SO-2"]);

    expect(await screen.findByText(/作成予定: 出荷指示 1件 \/ 出庫 1件/)).toBeInTheDocument();
    expect(screen.getByText(/要手動対応 1明細/)).toBeInTheDocument();
    expect(screen.getByText("出荷指示を作成 → 外部倉庫A")).toBeInTheDocument();
    expect(screen.getByText("品目A: 3")).toBeInTheDocument();
    expect(screen.getByText(/ロケーション: LOC-9/)).toBeInTheDocument();
  });

  it("要手動対応の明細には理由を出し、押すと出荷の画面へ移る", async () => {
    stubApi({ "SO-2": shipmentPlan });
    renderModal(["SO-2"]);

    expect(await screen.findByText(/残5 — 十分な数量の在庫がある候補なし/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "手動で作成する →" }));
    expect(push).toHaveBeenCalledWith("/inventory/shipping?tab=shipment");
  });

  it("計算でエラーになった受注は、そのエラーを出す", async () => {
    stubApi({ "SO-1": { orderId: "SO-1", instruction: null, shipment: null, manualItems: [], error: "在庫の取得に失敗" } });
    renderModal(["SO-1"]);
    expect(await screen.findByText("⚠️ 在庫の取得に失敗")).toBeInTheDocument();
  });

  it("作成できる出荷指示・出庫が無い時は、作成のボタンを押せない", async () => {
    stubApi({ "SO-2": { orderId: "SO-2", instruction: null, shipment: null, manualItems: shipmentPlan.manualItems } });
    renderModal(["SO-2"]);
    await screen.findByText(/作成予定: 出荷指示 0件 \/ 出庫 0件/);
    expect(screen.getByRole("button", { name: "この内容で作成する" })).toBeDisabled();
  });

  it("プレビューの計算に失敗したら、エラーを出し、作成のボタンを押せない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "計算できません" }, 500)));
    renderModal(["SO-1"]);
    expect(await screen.findByText("計算できません")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "この内容で作成する" })).toBeDisabled();
  });
});

describe("BulkShipmentPlanModal: 作成", () => {
  it("作成を押すと、受注ごとに作成して結果の文言を渡し、閉じる", async () => {
    const fetchMock = stubApi({ "SO-1": instructionPlan });
    const { onSuccess, onClose } = renderModal(["SO-1"]);

    fireEvent.click(await screen.findByRole("button", { name: "この内容で作成する" }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const executeCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith("/bulk-shipment-execute"));
    expect(executeCalls).toHaveLength(1);
    expect(onSuccess).toHaveBeenCalledWith(
      "一括作成が完了しました(出荷指示: 成功1/失敗0、出庫: 成功0/失敗0)",
    );
  });

  it("作成に失敗したら閉じず、エラーを出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/bulk-shipment-plan")) return json({ results: [instructionPlan] });
        return json({ message: "作成できません" }, 400);
      }),
    );
    const { onClose, onSuccess } = renderModal(["SO-1"]);

    fireEvent.click(await screen.findByRole("button", { name: "この内容で作成する" }));
    expect(await screen.findByText("作成できません")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
