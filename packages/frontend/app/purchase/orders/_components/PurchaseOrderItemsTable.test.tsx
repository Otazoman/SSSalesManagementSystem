import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PurchaseOrderItemsTable } from "./PurchaseOrderItemsTable";
import { PRODUCT_BY_IDS_PATH } from "../../../_shared/hooks/use-master-names";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** PERF-13: 品目の名前は by-ids で読む(I-1 → 部品A)。検索(keyword 付き)には I-1 だけを返す */
function stubProductApi() {
  const spy = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === PRODUCT_BY_IDS_PATH) {
      return jsonResponse([{ id: "I-1", name: "部品A", baseUnitCode: "PCS", taxCategoryCode: "T10" }]);
    }
    if (url.pathname === "/api/products") {
      return jsonResponse({ data: [{ id: "I-1", name: "部品A", baseUnitCode: "PCS", taxCategoryCode: "T10" }], pagination: { total: 1 } });
    }
    return jsonResponse([]);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// TSK-019: PurchaseOrderItemsTable のテスト(発注明細の表。希望納期と回答納期の連動(受注とつながらない明細だけ)・並べ替え・ロック・値引きの表示・税区分ごとの合計を確かめる)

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
  requestedDeliveryDate: null,
  answeredDeliveryDate: null,
  salesOrderItemId: null,
  purchaseRequestItemId: null,
  ...overrides,
});

function renderTable(items: unknown[], extra: Record<string, unknown> = {}) {
  const handlers = {
    onItemTypeChange: vi.fn(),
    onItemChange: vi.fn(),
    onItemMasterSelect: vi.fn(),
    onItemQuantityChange: vi.fn(),
    onAddItemRow: vi.fn(),
    onRemoveItemRow: vi.fn(),
    onMoveItemUp: vi.fn(),
    onMoveItemDown: vi.fn(),
  };
  render(
    <SwrTestWrapper>
    <PurchaseOrderItemsTable
      items={items as never}
      units={[{ code: "PCS", name: "個" }] as never}
      taxCategories={[{ code: "T10", name: "10%課税", taxType: "TAXABLE", taxRate: 0.1 }] as never}
      accounts={[{ code: "6100", name: "消耗品費" }] as never}
      isLocked={false}
      calcSubTotal={() => 1000}
      calcGrossSubTotal={() => 1000}
      calcDiscountTotal={() => 0}
      calcTax={() => 100}
      calcTaxBreakdown={() => ({ rate10: { excl: 1000, tax: 100 }, rate8: { excl: 0, tax: 0 }, rate0: { excl: 0, tax: 0 } })}
      calcTotal={() => 1100}
      {...handlers}
      {...extra}
    />
    </SwrTestWrapper>,
  );
  return handlers;
}

describe("PurchaseOrderItemsTable: 行の追加・並べ替え・削除", () => {
  it("明細が無いと、行を追加する案内を出す", () => {
    renderTable([]);
    expect(screen.getByText("明細行がありません。「行を追加」から入力してください。")).toBeInTheDocument();
  });

  it("行を追加・削除・並べ替えを、対応する行の番号つきで呼ぶ", () => {
    const h = renderTable([item(), item({ itemId: "I-2" })]);
    fireEvent.click(screen.getByRole("button", { name: "＋ 行を追加" }));
    expect(h.onAddItemRow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getAllByRole("button", { name: "🗑️" })[1]);
    expect(h.onRemoveItemRow).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getAllByTitle("下へ移動")[0]);
    expect(h.onMoveItemDown).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getAllByTitle("上へ移動")[1]);
    expect(h.onMoveItemUp).toHaveBeenCalledWith(1);
  });

  it("先頭行は上へ、最後の行は下へ動かせない", () => {
    renderTable([item(), item({ itemId: "I-2" })]);
    expect(screen.getAllByTitle("上へ移動")[0]).toBeDisabled();
    expect(screen.getAllByTitle("下へ移動")[1]).toBeDisabled();
  });

  it("ロック中は、行の追加・入力・削除を押せない", async () => {
    stubProductApi();
    renderTable([item()], { isLocked: true });
    expect(screen.getByRole("button", { name: "＋ 行を追加" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "🗑️" })).toBeDisabled();
    await waitFor(() => expect(screen.getByDisplayValue("I-1 部品A")).toBeDisabled());
    expect(screen.getAllByRole("spinbutton")[0]).toBeDisabled();
  });
});

describe("PurchaseOrderItemsTable: 納期の連動", () => {
  it("受注とつながらない明細で希望納期を変えると、回答納期も同じ日に合わせる", () => {
    const h = renderTable([item({ requestedDeliveryDate: "2026-11-01", answeredDeliveryDate: "2026-11-01" })]);
    fireEvent.change(screen.getByLabelText("1行目の希望納期"), { target: { value: "2026-11-10" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, {
      requestedDeliveryDate: "2026-11-10",
      answeredDeliveryDate: "2026-11-10",
    });
  });

  it("回答納期を手で別の日にした後は、希望納期を変えても回答納期を動かさない", () => {
    const h = renderTable([item({ requestedDeliveryDate: "2026-11-01", answeredDeliveryDate: "2026-11-05" })]);
    fireEvent.change(screen.getByLabelText("1行目の希望納期"), { target: { value: "2026-11-10" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { requestedDeliveryDate: "2026-11-10" });
  });

  it("受注とつながる明細の希望納期を変えても、回答納期は動かさない", () => {
    const h = renderTable([item({ salesOrderItemId: "SOI-1", requestedDeliveryDate: "2026-11-01", answeredDeliveryDate: "2026-11-01" })]);
    fireEvent.change(screen.getByLabelText("1行目の希望納期"), { target: { value: "2026-11-10" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { requestedDeliveryDate: "2026-11-10" });
    expect(screen.getByText("受注に紐付き")).toBeInTheDocument();
  });

  it("回答納期を変えると、その値を回答納期として渡し、空にすると null を渡す", () => {
    const h = renderTable([item()]);
    fireEvent.change(screen.getByLabelText("1行目の回答納期"), { target: { value: "2026-12-01" } });
    expect(h.onItemChange).toHaveBeenLastCalledWith(0, { answeredDeliveryDate: "2026-12-01" });

    // 値を入れた状態から空にすると、null を渡す(親は更新しないため、初期値を入れた明細で確かめる)
    const cleared = renderTable([item({ answeredDeliveryDate: "2026-12-01" })]);
    fireEvent.change(screen.getAllByLabelText("1行目の回答納期").at(-1)!, { target: { value: "" } });
    expect(cleared.onItemChange).toHaveBeenLastCalledWith(0, { answeredDeliveryDate: null });
  });

  it("購買申請から来た明細には「購買申請経由」を出す", () => {
    renderTable([item({ purchaseRequestItemId: "PRI-1" })]);
    expect(screen.getByText("購買申請経由")).toBeInTheDocument();
  });
});

describe("PurchaseOrderItemsTable: 入力欄と金額", () => {
  it("手入力の行は品目コードと品目名を別々に受け、変えた値を渡す", () => {
    const h = renderTable([item({ inputType: "DIRECT", itemId: "FREE-1", itemName: "" })]);
    fireEvent.change(screen.getByPlaceholderText("コード自由"), { target: { value: "FREE-2" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { itemId: "FREE-2" });
    fireEvent.change(screen.getByPlaceholderText("自由な品目名"), { target: { value: "自由品" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { itemName: "自由品" });
  });

  it("形式の切替・マスタの品目選択・数量・単価・単位・税区分を、それぞれの変更として渡す", async () => {
    stubProductApi();
    const user = userEvent.setup();
    const h = renderTable([item()]);
    fireEvent.change(screen.getByDisplayValue("マスタ選択"), { target: { value: "DIRECT" } });
    expect(h.onItemTypeChange).toHaveBeenCalledWith(0, "DIRECT");

    // 品目は候補検索で選ぶ。選んだ行(品目)を渡す
    await user.type(screen.getByRole("combobox", { name: "1行目の品目" }), "部品");
    await user.click(await screen.findByRole("option", { name: "I-1 部品A" }));
    expect(h.onItemMasterSelect).toHaveBeenCalledWith(0, expect.objectContaining({ id: "I-1", baseUnitCode: "PCS" }));

    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "4" } });
    expect(h.onItemQuantityChange).toHaveBeenCalledWith(0, 4);

    fireEvent.change(screen.getAllByRole("spinbutton")[1], { target: { value: "300" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { unitPrice: 300 });

    // 「-- 未選択 --」の選択肢は単位と税区分の2つあり、単位は先に並ぶ
    fireEvent.change(screen.getAllByDisplayValue("-- 未選択 --")[0], { target: { value: "PCS" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { unitCode: "PCS" });
  });

  it("勘定科目と明細備考を、それぞれの変更として渡す", () => {
    const h = renderTable([item()]);
    fireEvent.change(screen.getByDisplayValue("勘定科目(品目マスタに従う)"), { target: { value: "6100" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { accountCode: "6100" });
    fireEvent.change(screen.getByPlaceholderText("明細備考(任意)"), { target: { value: "至急" } });
    expect(h.onItemChange).toHaveBeenCalledWith(0, { memo: "至急" });
  });

  it("単価と数量の積が負の行には「値引き」の印を出す", () => {
    renderTable([item({ quantity: 1, unitPrice: -100 })]);
    expect(screen.getByText("値引き")).toBeInTheDocument();
  });

  it("値引きの合計があれば、値引き合計の行を出す。無ければ出さない", () => {
    const { unmount } = render(
      <PurchaseOrderItemsTable
        items={[item()] as never}
        units={[]}
        taxCategories={[]}
        isLocked={false}
        onItemTypeChange={vi.fn()}
        onItemChange={vi.fn()}
        onItemMasterSelect={vi.fn()}
        onItemQuantityChange={vi.fn()}
        onAddItemRow={vi.fn()}
        onRemoveItemRow={vi.fn()}
        onMoveItemUp={vi.fn()}
        onMoveItemDown={vi.fn()}
        calcSubTotal={() => 800}
        calcGrossSubTotal={() => 1000}
        calcDiscountTotal={() => -200}
        calcTax={() => 80}
        calcTaxBreakdown={() => ({ rate10: { excl: 800, tax: 80 }, rate8: { excl: 0, tax: 0 }, rate0: { excl: 0, tax: 0 } })}
        calcTotal={() => 880}
      />,
    );
    expect(screen.getByText("値引き合計:")).toBeInTheDocument();
    expect(screen.getByText("-¥200")).toBeInTheDocument();
    expect(screen.getByText("¥880")).toBeInTheDocument();
    unmount();

    renderTable([item()]);
    expect(screen.queryByText("値引き合計:")).not.toBeInTheDocument();
  });

  it("税率ごとの内訳は対象のあるものだけ出し、合計の税込金額を出す", () => {
    renderTable([item()]);
    expect(screen.getByText("消費税 (10%対象):")).toBeInTheDocument();
    expect(screen.queryByText("消費税 (8%対象):")).not.toBeInTheDocument();
    expect(screen.queryByText("非課税分:")).not.toBeInTheDocument();
    expect(screen.getByText("¥1,100")).toBeInTheDocument();
  });
});
