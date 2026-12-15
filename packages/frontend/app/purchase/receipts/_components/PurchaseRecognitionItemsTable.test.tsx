import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseRecognitionItemsTable } from "./PurchaseRecognitionItemsTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { PRODUCT_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

// PERF-13: 品目は候補検索(/api/products)と by-ids で読む(I-1 部品A)
const product = { id: "I-1", name: "部品A", baseUnitCode: "PCS", taxCategoryCode: "TAX_10" };
function stubProductApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
      if (url.pathname === PRODUCT_BY_IDS_PATH) return json([product]);
      if (url.pathname === "/api/products") return json({ data: [product], pagination: { total: 1 } });
      return json([]);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// TSK-019: PurchaseRecognitionItemsTable のテスト(仕入の明細表。行の追加・削除(最後の1行は消せない)・並べ替え・形式の切替・値引きの表示・税区分ごとの合計を確かめる)

const item = (overrides: Record<string, unknown> = {}) => ({
  itemId: "I-1",
  itemName: "",
  inputType: "MASTER",
  quantity: 2,
  unitPrice: 500,
  unitCode: "",
  taxCategoryCode: "",
  memo: "",
  accountCode: "",
  sourceOrderItemId: null,
  ...overrides,
});

function renderTable(items: unknown[], extra: Partial<React.ComponentProps<typeof PurchaseRecognitionItemsTable>> = {}) {
  const handlers = {
    onItemTypeChange: vi.fn(),
    onItemChange: vi.fn(),
    onItemMasterSelect: vi.fn(),
    onAddItemRow: vi.fn(),
    onRemoveItemRow: vi.fn(),
    onMoveItemUp: vi.fn(),
    onMoveItemDown: vi.fn(),
  };
  render(
    <SwrTestWrapper>
      <PurchaseRecognitionItemsTable
        items={items as never}
        units={[]}
        taxCategories={[]}
        calcSubTotal={() => 1000}
        calcGrossSubTotal={() => 1000}
        calcDiscountTotal={() => 0}
        calcTax={() => 100}
        calcTotal={() => 1100}
        {...handlers}
        {...extra}
      />
    </SwrTestWrapper>,
  );
  return handlers;
}

describe("PurchaseRecognitionItemsTable: 行の操作", () => {
  it("行を追加ボタンで行の追加を呼ぶ", () => {
    const handlers = renderTable([item()]);
    fireEvent.click(screen.getByRole("button", { name: "＋ 行を追加" }));
    expect(handlers.onAddItemRow).toHaveBeenCalledTimes(1);
  });

  it("明細が1行だけの時は削除できず、2行なら削除できる", () => {
    const { unmount } = render(
      <PurchaseRecognitionItemsTable
        items={[item()] as never}
        calcSubTotal={() => 0}
        calcGrossSubTotal={() => 0}
        calcDiscountTotal={() => 0}
        calcTax={() => 0}
        calcTotal={() => 0}
        onItemTypeChange={vi.fn()}
        onItemChange={vi.fn()}
        onItemMasterSelect={vi.fn()}
        onAddItemRow={vi.fn()}
        onRemoveItemRow={vi.fn()}
        onMoveItemUp={vi.fn()}
        onMoveItemDown={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "🗑️" })).toBeDisabled();
    unmount();

    const handlers = renderTable([item(), item({ itemId: "I-2" })]);
    const deletes = screen.getAllByRole("button", { name: "🗑️" });
    expect(deletes[1]).toBeEnabled();
    fireEvent.click(deletes[1]);
    expect(handlers.onRemoveItemRow).toHaveBeenCalledWith(1);
  });

  it("先頭行は上へ、最後の行は下へ動かせない", () => {
    const handlers = renderTable([item(), item({ itemId: "I-2" })]);
    const up = screen.getAllByTitle("上へ移動");
    const down = screen.getAllByTitle("下へ移動");
    expect(up[0]).toBeDisabled();
    expect(down[1]).toBeDisabled();
    fireEvent.click(down[0]);
    expect(handlers.onMoveItemDown).toHaveBeenCalledWith(0);
    fireEvent.click(up[1]);
    expect(handlers.onMoveItemUp).toHaveBeenCalledWith(1);
  });
});

describe("PurchaseRecognitionItemsTable: 入力欄", () => {
  it("形式を手入力に変えると、形式の変更を呼ぶ", () => {
    const handlers = renderTable([item()]);
    fireEvent.change(screen.getByDisplayValue("マスタ選択"), { target: { value: "DIRECT" } });
    expect(handlers.onItemTypeChange).toHaveBeenCalledWith(0, "DIRECT");
  });

  it("手入力の行は品目コードと品目名を別々の欄で受け、品目名の入力を itemName として渡す", () => {
    const handlers = renderTable([item({ inputType: "DIRECT", itemId: "FREE-1", itemName: "" })]);
    expect(screen.getByDisplayValue("FREE-1")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("自由な品目名"), { target: { value: "自由品" } });
    expect(handlers.onItemChange).toHaveBeenCalledWith(0, "itemName", "自由品");
  });

  it("マスタ選択の行は品目を候補検索で選び直すと、選んだ品目を渡す。数量は数値にして渡す", async () => {
    stubProductApi();
    const user = userEvent.setup();
    const handlers = renderTable([item()]);
    await waitFor(() => expect(screen.getByDisplayValue("I-1 部品A")).toBeInTheDocument());
    await user.type(screen.getByRole("combobox", { name: "1行目の品目" }), "部品");
    await user.click(await screen.findByRole("option", { name: "I-1 部品A" }));
    expect(handlers.onItemMasterSelect).toHaveBeenCalledWith(0, expect.objectContaining({ id: "I-1", baseUnitCode: "PCS" }));

    fireEvent.change(screen.getByDisplayValue("2"), { target: { value: "3" } });
    expect(handlers.onItemChange).toHaveBeenCalledWith(0, "quantity", 3);
  });

  it("発注明細から来た行には、その印を出す", () => {
    renderTable([item({ sourceOrderItemId: "POI-1" })]);
    expect(screen.getByText("発注明細由来")).toBeInTheDocument();
  });
});

describe("PurchaseRecognitionItemsTable: 金額と合計", () => {
  it("単価と数量の積が負の行には「値引き」の印を出す", () => {
    renderTable([item({ quantity: -1, unitPrice: 500 })]);
    expect(screen.getByText("値引き")).toBeInTheDocument();
  });

  it("値引きの合計がある時だけ、値引き合計の行を出す", () => {
    const { unmount } = render(
      <PurchaseRecognitionItemsTable
        items={[item()] as never}
        calcSubTotal={() => 0}
        calcGrossSubTotal={() => 1000}
        calcDiscountTotal={() => -200}
        calcTax={() => 0}
        calcTotal={() => 800}
        onItemTypeChange={vi.fn()}
        onItemChange={vi.fn()}
        onItemMasterSelect={vi.fn()}
        onAddItemRow={vi.fn()}
        onRemoveItemRow={vi.fn()}
        onMoveItemUp={vi.fn()}
        onMoveItemDown={vi.fn()}
      />,
    );
    expect(screen.getByText("値引き合計:")).toBeInTheDocument();
    expect(screen.getByText("-¥200")).toBeInTheDocument();
    unmount();

    renderTable([item()]);
    expect(screen.queryByText("値引き合計:")).not.toBeInTheDocument();
  });

  it("税区分ごとの内訳を渡されたら、対象のある税率だけ内訳を出す", () => {
    renderTable([item()], {
      calcTaxBreakdown: () => ({
        rate10: { excl: 1000, tax: 100 },
        rate8: { excl: 0, tax: 0 },
        rate0: { excl: 0, tax: 0 },
      }),
    });
    expect(screen.getByText("消費税 (10%対象):")).toBeInTheDocument();
    expect(screen.queryByText("消費税 (8%対象):")).not.toBeInTheDocument();
    expect(screen.queryByText("非課税分:")).not.toBeInTheDocument();
  });

  it("内訳を渡さない時は、消費税(10%)の合計だけを出す", () => {
    renderTable([item()]);
    expect(screen.getByText("消費税 (10%):")).toBeInTheDocument();
    expect(screen.getByText("¥1,100")).toBeInTheDocument();
  });
});
