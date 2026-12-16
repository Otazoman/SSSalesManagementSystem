import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, type RenderOptions } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { InventoryHistoryPanel } from "./InventoryHistoryPanel";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";
import {
  receiptDetailFixture,
  receiptHeaderFixture,
  receiptItemFixture,
  receiptListFixture,
} from "../_test-support/receipt-api-fixtures";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: InventoryHistoryPanel のテスト(入庫/出庫の切替と固定表示・行の明細展開・倉庫間移動の表示・差戻しの修正再申請の引数・承認機能有効時のCSVインポート無効化)
// 権限・ページ設定・CSV・進捗確認の部品は差し替え、一覧と明細の取得(useInventoryHistory)は実物を使う
const h = vi.hoisted(() => ({
  perms: {
    isReceivingWfEnabled: false,
    isShippingWfEnabled: false,
    isReceivingResultWfEnabled: false,
    isShippingResultWfEnabled: false,
    canCreate: true,
    canUpdate: true,
  },
  download: vi.fn<(url: string) => Promise<void>>(async () => {}),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: h.download }),
}));
vi.mock("../../../_shared/ui/DocumentCompletionControl", () => ({
  DocumentCompletionControl: () => null,
}));
vi.mock("./SourceDocumentLink", () => ({
  SourceDocumentLink: () => null,
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const warehouses = [
  { id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" },
  { id: "WH-2", name: "第2倉庫", warehouseType: "EXTERNAL", status: "active" },
];

const receiptHeader = receiptHeaderFixture({
  id: "R1",
  receivedDate: "2026-11-05T00:00:00.000Z",
  status: "REMANDED",
  memo: "前回入庫",
  createdBy: "E001",
  createdAt: "2026-11-05T00:00:00.000Z",
  partnerId: "P-SUP",
  orderId: "PO-1",
  sourceWarehouseId: "WH-2",
});

const receiptDetail = receiptDetailFixture(receiptHeader, [
  receiptItemFixture({
    id: "RI1",
    itemId: "ITEM-1",
    warehouseId: "WH-1",
    locationId: "LOC-1",
    receivedQuantity: 6,
    accountCode: "ACC-1",
  }),
]);

// PERF-15: 作成者・ロケーションは全件を読まず、候補検索(keyword)と id(by-ids)で引く
const users = [{ id: "U1", employeeNumber: "E001", name: "山田太郎", status: "active" }];
const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-2", name: "B-01", status: "active" },
];

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  const params = new URL(url, "http://localhost").searchParams;
  if (url.startsWith("/api/stock-receipts/R1")) return json(receiptDetail);
  if (url.startsWith("/api/stock-receipts")) return json(receiptListFixture([receiptHeader]));
  if (url.startsWith("/api/stock-shipments")) return json([]);
  if (url.startsWith("/api/warehouses")) return json(warehouses);
  if (url.startsWith("/api/users/by-ids")) {
    const ids = (params.get("ids") ?? "").split(",");
    return json(users.filter((u) => ids.includes(u.employeeNumber)));
  }
  if (url.startsWith("/api/users?")) {
    const keyword = params.get("keyword") ?? "";
    const rows = users.filter((u) => u.name.includes(keyword) || u.employeeNumber.includes(keyword));
    return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
  }
  if (url.startsWith("/api/locations/by-ids")) {
    const ids = (params.get("ids") ?? "").split(",");
    return json(locations.filter((l) => ids.includes(l.id)));
  }
  if (url.startsWith("/api/locations?")) {
    const rows = locations.filter((l) => l.warehouseId === params.get("warehouseId") && l.name.includes(params.get("keyword") ?? ""));
    return json({ data: rows, pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 } });
  }
  return json([]);
});

beforeEach(() => {
  h.perms.isReceivingWfEnabled = false;
  h.perms.isReceivingResultWfEnabled = false;
  h.perms.isShippingWfEnabled = false;
  h.perms.isShippingResultWfEnabled = false;
  h.perms.canCreate = true;
  h.perms.canUpdate = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  h.download.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function calledUrls(prefix: string) {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith(prefix));
}

describe("InventoryHistoryPanel", () => {
  it("初期表示は入庫履歴の一覧を取り、入庫/出庫の切替ボタンを出す", async () => {
    render(<InventoryHistoryPanel />);
    expect(await screen.findByText("R1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "📥 入庫履歴" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "📤 出庫履歴" })).toBeTruthy();
    expect(calledUrls("/api/stock-receipts").length).toBeGreaterThan(0);
  });

  it("lockedType を指定すると切替を出さず、その種類の一覧だけを取る", async () => {
    render(<InventoryHistoryPanel lockedType="shipment" />);
    expect(screen.getByText("📤 出庫履歴")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "📥 入庫履歴" })).toBeNull();
    await waitFor(() => expect(calledUrls("/api/stock-shipments").length).toBeGreaterThan(0));
    expect(calledUrls("/api/stock-receipts")).toEqual([]);
  });

  it("出庫履歴に切り替えると出庫の一覧を取り直す", async () => {
    render(<InventoryHistoryPanel />);
    await screen.findByText("R1");
    fireEvent.click(screen.getByRole("button", { name: "📤 出庫履歴" }));
    await waitFor(() => expect(calledUrls("/api/stock-shipments").length).toBeGreaterThan(0));
  });

  it("行を押すと明細(品目・検品結果・数量)を表示する", async () => {
    render(<InventoryHistoryPanel />);
    fireEvent.click(await screen.findByRole("row", { name: /R1/ }));
    // 一覧の幅に合わせた表示が重なる場合があるため、明細の行(品目の欄を持つ tr)を取る
    const itemRow = (await screen.findAllByText("ITEM-1"))[0].closest("tr") as HTMLElement;
    expect(itemRow.textContent).toContain("🟢 良品");
    expect(itemRow.textContent).toContain("6");
    expect(calledUrls("/api/stock-receipts/R1")).toHaveLength(1);
  });

  it("倉庫間移動の伝票には移動元の倉庫を表示する", async () => {
    render(<InventoryHistoryPanel />);
    await screen.findByText("R1");
    expect(await screen.findByText(/倉庫間移動/)).toBeTruthy();
    expect(screen.getByText(/移動元:/).textContent).toContain("[WH-2] 第2倉庫");
  });

  it("差戻しの明細を開いて修正再申請を押すと、元の伝票の情報を onEdit へ渡す", async () => {
    const onEdit = vi.fn();
    render(<InventoryHistoryPanel onEdit={onEdit} />);
    fireEvent.click(await screen.findByRole("row", { name: /R1/ }));
    fireEvent.click(await screen.findByRole("button", { name: "✏️ 修正して再申請" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    const [type, headerId, items, partnerId, transferWarehouseId, meta] = onEdit.mock.calls[0];
    expect(type).toBe("receipt");
    expect(headerId).toBe("R1");
    expect(items).toHaveLength(1);
    expect(partnerId).toBe("P-SUP");
    expect(transferWarehouseId).toBe("WH-2");
    expect(meta).toEqual({ orderId: "PO-1", warehouseType: "NORMAL" });
  });

  it("作成者は候補検索で選び、社員番号を条件に送る。一覧の作成者は名前で出す(by-ids で読む)", async () => {
    render(<InventoryHistoryPanel />);
    expect(await screen.findByText("山田太郎")).toBeTruthy();
    expect(calledUrls("/api/users/by-ids")).toEqual(["/api/users/by-ids?ids=E001"]);
    // 作成者の全件は読まない(候補検索の keyword だけ)
    expect(calledUrls("/api/users?").every((u) => u.includes("keyword="))).toBe(true);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("作成者"), "山田");
    await user.click(await screen.findByRole("option", { name: "山田太郎(E001)" }));
    await waitFor(() => expect(calledUrls("/api/stock-receipts").some((u) => u.includes("createdBy=E001"))).toBe(true));
  });

  it("ロケーションは倉庫を選ぶまで選べず、選ぶとその倉庫の中から候補検索する", async () => {
    render(<InventoryHistoryPanel />);
    await screen.findByText("R1");
    expect(screen.getByLabelText("ロケーション")).toBeDisabled();

    const user = userEvent.setup();
    fireEvent.change(screen.getByText("本社倉庫").closest("select") as HTMLSelectElement, { target: { value: "WH-1" } });
    await user.type(screen.getByLabelText("ロケーション"), "A");
    await user.click(await screen.findByRole("option", { name: "A-01(LOC-1)" }));
    await waitFor(() => expect(calledUrls("/api/stock-receipts").some((u) => u.includes("locationId=LOC-1"))).toBe(true));
    expect(calledUrls("/api/locations").every((u) => u.includes("warehouseId=WH-1"))).toBe(true);
  });

  it("承認機能が有効な間もCSVインポートは押せ、承認申請中で取り込む旨を表示する", async () => {
    h.perms.isReceivingWfEnabled = true;
    render(<InventoryHistoryPanel />);
    await screen.findByText("R1");
    const importButton = screen.getByRole("button", { name: "📤 CSVインポート" }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(false);
    expect(screen.getByText("承認機能が有効なため、CSV の伝票は承認申請中で取り込みます。承認されると在庫に反映されます")).toBeInTheDocument();
  });

  it("CSVダウンロードは種類ごとの一覧URLの条件を渡す", async () => {
    render(<InventoryHistoryPanel />);
    await screen.findByText("R1");
    fireEvent.click(screen.getByRole("button", { name: "📥 CSVダウンロード" }));
    await waitFor(() => expect(h.download).toHaveBeenCalledWith("/api/stock-receipts/csv-download"));
  });
});
