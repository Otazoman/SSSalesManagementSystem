import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor, act, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { AuditScanPanel } from "./AuditScanPanel";
import { byIdsBody, byScanCodeBody } from "../../_test-support/master-lookup-fixtures";

// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

// TSK-019: AuditScanPanel のテスト(スキャン結果の照合(ロケーション・バーコード)・差異表示・権限による送信ボタンの出し分け・修正再申請モードの表示)
// 権限と読取り(BarcodeScanner)は差し替え、読取り結果の受け渡しと画面の組み立てを確かめる
const h = vi.hoisted(() => ({
  perms: {
    isInventoryWfEnabled: false,
    departments: [] as unknown[],
    canCreate: true,
    canUpdate: true,
  },
  detect: { current: null as null | ((text: string) => void) },
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../../stock/_components/BarcodeScanner", () => ({
  BarcodeScanner: ({ label, onDetect }: { label: string; onDetect: (text: string) => void }) => {
    h.detect.current = onDetect;
    return <div>{label}</div>;
  },
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const locations = [
  { id: "LOC-1", warehouseId: "WH-1", name: "A-01", status: "active" },
  { id: "LOC-2", warehouseId: "WH-1", name: "A-02", status: "active" },
];
const products = [
  { id: "ITEM-1", name: "ボルトA", productBarcode: "4901234567890", accountCode: null, baseUnitCode: "PCS", status: "active" },
  { id: "ITEM-2", name: "ナットB", productBarcode: null, accountCode: null, baseUnitCode: "PCS", status: "active" },
];
// LOC-1 は在庫1件(品目が自動選択され理論数量10)
const stocks = [
  {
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
  },
];

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  // ロケーションは全件を読まず、読み取ったコードを id(by-ids)で1件引く(PERF-15)
  if (url.startsWith("/api/locations/by-ids")) return json(byIdsBody(locations, url));
  if (url.startsWith("/api/warehouses")) return json([{ id: "WH-1", name: "本社倉庫", warehouseType: "NORMAL", status: "active" }]);
  // 品目は全件を読まず、読み取りコード(by-scan-code)と id(by-ids)で1件ずつ引く(PERF-13)
  if (url.startsWith("/api/products/by-scan-code")) return json(byScanCodeBody(products, url));
  if (url.startsWith("/api/products/by-ids")) return json(byIdsBody(products, url));
  if (url.startsWith("/api/stocks")) return json(stocks);
  return json([]);
});

beforeEach(() => {
  h.perms.isInventoryWfEnabled = false;
  h.perms.canCreate = true;
  h.perms.canUpdate = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderLoaded(onSuccess = vi.fn()) {
  render(<AuditScanPanel onSuccess={onSuccess} />);
  // スキャン欄が出るまで待つ
  await waitFor(() => expect(screen.getByRole("button", { name: "① ロケーションをスキャン" })).toBeTruthy());
  await waitFor(() => expect(h.detect.current).not.toBeNull());
  // 在庫(理論数量の元)はマスタの後に読むため、その取得完了まで待つ
  await waitFor(() =>
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toContain("/api/stocks"),
  );
  return { onSuccess };
}

describe("AuditScanPanel", () => {
  it("ロケーションを読み取ると、そのロケーションと理論数量を表示する", async () => {
    await renderLoaded();
    await act(async () => {
      h.detect.current?.("LOC-1");
    });
    expect(await screen.findByText("✅ ロケーションを読み取りました: LOC-1 (A-01)")).toBeTruthy();
    expect(screen.getByText("LOC-1 (A-01)")).toBeTruthy();
    // ロケーションの一覧は読まず、読み取ったコードを id で1件引く(PERF-15)
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u === "/api/locations" || u.startsWith("/api/locations?"))).toBe(false);
    expect(urls).toContain("/api/locations/by-ids?ids=LOC-1");
    expect(screen.getByText("ITEM-1 (ボルトA)")).toBeTruthy();
    expect(screen.getByText("理論数量: 10")).toBeTruthy();
  });

  it("該当しないロケーションコードはエラーを出し、選択は変わらない", async () => {
    await renderLoaded();
    await act(async () => {
      h.detect.current?.("LOC-X");
    });
    expect(await screen.findByText("ロケーションコード「LOC-X」に該当するロケーションが見つかりません")).toBeTruthy();
    // 選択中のロケーション・品目がどちらも未選択のまま
    expect(screen.getAllByText("未選択")).toHaveLength(2);
  });

  it("品目をスキャンモードで読むと、商品バーコードで照合する(商品IDでは照合しない)", async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "② 品目をスキャン(未登録在庫の場合のみ)" }));

    await act(async () => {
      h.detect.current?.("ITEM-1");
    });
    expect(await screen.findByText("バーコード「ITEM-1」に該当する品目が見つかりません")).toBeTruthy();

    await act(async () => {
      h.detect.current?.("4901234567890");
    });
    expect(await screen.findByText("✅ 品目を読み取りました: ITEM-1 (ボルトA)")).toBeTruthy();
    // 読んだコードは by-scan-code で1件引く(全件は読まない)
    const scanUrls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("by-scan-code"));
    expect(scanUrls).toEqual([
      "/api/products/by-scan-code?code=ITEM-1",
      "/api/products/by-scan-code?code=4901234567890",
    ]);
    expect(fetchMock.mock.calls.map((c) => String(c[0])).some((u) => u === "/api/products" || u.startsWith("/api/products?"))).toBe(false);
  });

  it("品目の照合に失敗したら、その内容をエラーとして出す", async () => {
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "② 品目をスキャン(未登録在庫の場合のみ)" }));
    fetchMock.mockImplementationOnce(async () => json({ message: "一時的に失敗しました" }, 500));

    await act(async () => {
      h.detect.current?.("4901234567890");
    });
    expect(await screen.findByText("一時的に失敗しました")).toBeTruthy();
  });

  it("実棚数量を入れると差異を表示し、差異理由の注記も出る", async () => {
    await renderLoaded();
    await act(async () => {
      h.detect.current?.("LOC-1");
    });
    await screen.findByText("理論数量: 10");

    const counted = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(counted, { target: { value: "8" } });
    expect(await screen.findByText("-2")).toBeTruthy();
    expect(screen.getByText(/理論数量と差異があります/)).toBeTruthy();
  });

  it("作成権限が無いと確定ボタンは押せず、権限の案内を出す", async () => {
    h.perms.canCreate = false;
    await renderLoaded();
    const button = screen.getByRole("button", { name: "棚卸確定" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("棚卸を登録する権限が無いため、登録できません。")).toBeTruthy();
  });

  it("差戻しの修正モードでは修正の見出しと再申請ボタンを出し、更新権限が無ければ押せない", async () => {
    h.perms.canUpdate = false;
    const audit = {
      id: "A1",
      currentApprovalLayer: 1,
      approvalFlowId: null,
      qrCodeKey: null,
      itemId: "ITEM-2",
      warehouseId: "WH-1",
      locationId: "LOC-2",
      lotNumber: "NONE",
      accountCode: "ACC-2",
      qualityStatus: "NORMAL",
      theoreticalQuantity: 0,
      countedQuantity: 3,
      differenceQuantity: 3,
      status: "REMANDED",
      memo: null,
      createdBy: "E001",
      createdAt: "2026-11-20T00:00:00.000Z",
    };
    render(
      <AuditScanPanel
        onSuccess={vi.fn()}
        editTarget={{ auditId: "A1", audit }}
        onCancelEdit={vi.fn()}
      />,
    );
    expect(await screen.findByText(/棚卸\[A1\]を修正して再申請します/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "✏️ 修正して再申請する" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("棚卸を変更する権限が無いため、修正して再申請できません。")).toBeTruthy();
  });
});
