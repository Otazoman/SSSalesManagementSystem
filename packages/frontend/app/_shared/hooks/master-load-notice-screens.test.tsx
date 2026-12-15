// BUG-170: 入力画面の選択肢マスタが読めなかった時、画面の通知(MasterLoadErrorNotice)が出て、
// 「再読み込み」で失敗したマスタを読み直すことを、代表3画面(受注・発注・出荷指示)の hook で確認する。
// 画面と同じ組み立て(hook の masterLoadFailures を MasterLoadErrorNotice に渡す)で描画する。
import { describe, it, expect, vi, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { MasterLoadErrorNotice } from "../ui/MasterLoadErrorNotice";
import { useOrders } from "../../sales/orders/_hooks/useOrders";
import { usePurchaseOrderMasters } from "../../purchase/orders/_hooks/usePurchaseOrderMasters";
import { useShipmentInstructionForm } from "../../inventory/stock/_hooks/useShipmentInstructionForm";

vi.mock("../app/permission-context", () => ({
  usePermissionContext: () => ({ user: { id: "LOGIN-USER-1" } }),
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const PRODUCTS = [{ id: "ITEM-1", name: "ボルトA", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" }];

/** /api/products だけ、最初の failTimes 回は失敗させる。呼び出し回数を数える */
function stubApi(failTimes: number) {
  let productCalls = 0;
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method && init.method !== "GET") return json({ message: "ok" });
    if (url.startsWith("/api/products")) {
      productCalls += 1;
      return productCalls <= failTimes ? json({ message: "品目の取得に失敗しました" }, 500) : json(PRODUCTS);
    }
    return json([]);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { fetchSpy, productCalls: () => productCalls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function OrdersScreen() {
  const orders = useOrders({ canRead: true, permsLoading: false });
  return <MasterLoadErrorNotice failures={orders.masterLoadFailures} />;
}

function PurchaseOrderScreen() {
  const masters = usePurchaseOrderMasters({ canRead: true });
  return <MasterLoadErrorNotice failures={masters.masterLoadFailures} />;
}

function ShipmentInstructionScreen() {
  const form = useShipmentInstructionForm(() => undefined, null, null, null);
  return (
    <>
      <MasterLoadErrorNotice failures={form.masterLoadFailures} />
      <p data-testid="form-error">{form.error}</p>
    </>
  );
}

function renderScreen(ui: ReactElement) {
  return render(<SwrTestWrapper>{ui}</SwrTestWrapper>);
}

describe("BUG-170 代表画面: 品目マスタの読み込み失敗と再読み込み", () => {
  it("受注: 品目マスタが失敗すると通知が出て、再読み込みで読み直し、成功すると消える", async () => {
    const api = stubApi(1);
    renderScreen(<OrdersScreen />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("次のマスタを読み込めませんでした: 品目マスタ。");

    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.productCalls()).toBe(2);
  });

  it("発注: 品目マスタが失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi(1);
    renderScreen(<PurchaseOrderScreen />);

    expect(await screen.findByRole("alert")).toHaveTextContent("品目マスタ");

    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.productCalls()).toBe(2);
  });

  it("出荷指示: 品目マスタが失敗すると通知が出て、再読み込みで読み直す(失敗が続けば通知は残る)", async () => {
    const api = stubApi(2);
    renderScreen(<ShipmentInstructionScreen />);

    expect(await screen.findByRole("alert")).toHaveTextContent("品目マスタ");
    // マスタの失敗は保存時のエラー欄には出さない(通知に一本化)
    expect(screen.getByTestId("form-error").textContent).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));

    // 2回目も失敗するので、通知は残る
    await waitFor(() => expect(api.productCalls()).toBe(2));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("品目マスタ"));

    fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.productCalls()).toBe(3);
  });

  it("マスタが正常に読めていれば通知は出ない", async () => {
    stubApi(0);
    renderScreen(<PurchaseOrderScreen />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    // 読み込み完了まで少し待ってから、通知が無いことを確かめる
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
