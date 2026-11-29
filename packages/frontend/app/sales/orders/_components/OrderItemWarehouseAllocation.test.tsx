import type { ComponentProps } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrderItemWarehouseAllocation } from "./OrderItemWarehouseAllocation";

// TSK-019: OrderItemWarehouseAllocation のテスト(倉庫指定の on/off・在庫の多い倉庫からの自動提案・内訳合計・バックオーダーの表示)

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const stock = [
  { warehouseId: "W-A", warehouseName: "本社倉庫", available: 4 },
  { warehouseId: "W-B", warehouseName: "大阪倉庫", available: 8 },
  { warehouseId: "W-C", warehouseName: "空の倉庫", available: 0 },
];

function renderAllocation(overrides: Partial<ComponentProps<typeof OrderItemWarehouseAllocation>> = {}) {
  const onChange = vi.fn();
  render(
    <OrderItemWarehouseAllocation
      itemId="PRD-1"
      inputType="MASTER"
      quantity={10}
      onChange={onChange}
      {...overrides}
    />,
  );
  return { onChange };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OrderItemWarehouseAllocation: 倉庫指定の on/off", () => {
  it("指定をonにすると在庫を取得し、在庫の多い倉庫から順に数量を割り当てて提案する", async () => {
    const fetchMock = vi.fn<(url?: unknown, init?: unknown) => Promise<Response>>(async () => json(stock));
    vi.stubGlobal("fetch", fetchMock);
    const { onChange } = renderAllocation();

    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());

    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/sales-orders/warehouse-stock/PRD-1");
    // 在庫 4 の本社倉庫と在庫 8 のうち 6 を割り当てる(在庫の無い倉庫は飛ばす)
    expect(JSON.parse(onChange.mock.calls[0][0])).toEqual([
      { warehouseId: "W-A", quantity: 4 },
      { warehouseId: "W-B", quantity: 6 },
    ]);
    expect(screen.getByText("内訳合計 10 / 数量 10")).toBeInTheDocument();
  });

  it("指定をoffにすると、明細の指定を空にして内訳を隠す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(stock)));
    const { onChange } = renderAllocation({ value: JSON.stringify([{ warehouseId: "W-A", quantity: 10 }]) });

    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText(/内訳合計/)).not.toBeInTheDocument();
  });

  it("直接入力(DIRECT)の明細では、何も出さない", () => {
    const { container } = render(
      <OrderItemWarehouseAllocation itemId="" inputType="DIRECT" quantity={1} onChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("OrderItemWarehouseAllocation: 内訳", () => {
  it("保存済みの指定があれば、その内訳を開いた状態で出す", () => {
    renderAllocation({ value: JSON.stringify([{ warehouseId: "W-A", quantity: 3 }]) });
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("内訳合計 3 / 数量 10")).toBeInTheDocument();
  });

  it("内訳の合計が数量と違う時は、その旨が分かる文言を出す", () => {
    renderAllocation({ value: JSON.stringify([{ warehouseId: "W-A", quantity: 3 }]) });
    expect(screen.getByText("内訳合計 3 / 数量 10")).toHaveClass("text-amber-600");
  });

  it("数量を変えると、内訳の数量を反映して通知する", () => {
    const { onChange } = renderAllocation({ value: JSON.stringify([{ warehouseId: "W-A", quantity: 3 }]) });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "5" } });
    expect(JSON.parse(onChange.mock.calls.at(-1)![0])).toEqual([{ warehouseId: "W-A", quantity: 5 }]);
  });

  it("内訳を削除すると、残りの内訳を通知し、無くなれば指定を空にする", () => {
    const { onChange } = renderAllocation({ value: JSON.stringify([{ warehouseId: "W-A", quantity: 10 }]) });
    fireEvent.click(screen.getByRole("button", { name: "✕" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("壊れた指定の値は無視し、内訳は空で開く", () => {
    renderAllocation({ value: "{not json" });
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByText("内訳合計 0 / 数量 10")).toBeInTheDocument();
  });
});

describe("OrderItemWarehouseAllocation: 不足の表示", () => {
  it("バックオーダーの数量があれば、不足の数を出す", () => {
    renderAllocation({ backorderedQuantity: 2 });
    expect(screen.getByText("⚠ 不足 2(バックオーダー)")).toBeInTheDocument();
  });

  it("バックオーダーが無ければ、不足の表示を出さない", () => {
    renderAllocation({ backorderedQuantity: 0 });
    expect(screen.queryByText(/不足/)).not.toBeInTheDocument();
  });
});
