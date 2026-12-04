import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AuditHistoryPanel } from "./AuditHistoryPanel";

// TSK-019: AuditHistoryPanel のテスト(一覧の表示・差戻しの修正再申請の出し分け・承認機能有効時のCSVインポート無効化・状態タブで検索・CSVダウンロードの呼び出し)
// 権限・ページ設定・CSVダウンロードは差し替え、一覧の取得(useAuditHistory)は実物を使う
const h = vi.hoisted(() => ({
  perms: { isInventoryWfEnabled: false, canCreate: true, canUpdate: true },
  download: vi.fn<(url: string) => Promise<void>>(async () => {}),
}));

vi.mock("../../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => h.perms,
}));
vi.mock("../../../_shared/hooks/use-pagination-setting", () => ({
  usePaginationSetting: () => ({ paginationEnabled: false }),
}));
vi.mock("../../../_shared/hooks/use-csv-download", () => ({
  useCsvDownload: () => ({ download: h.download }),
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const audits = [
  {
    id: "A1",
    itemId: "ITEM-1",
    warehouseId: "WH-1",
    locationId: "LOC-1",
    lotNumber: "NONE",
    accountCode: "ACC-1",
    qualityStatus: "NORMAL",
    theoreticalQuantity: 10,
    countedQuantity: 12,
    differenceQuantity: 2,
    status: "APPROVED",
    memo: "数え直し",
    createdBy: "E001",
    createdAt: "2026-11-01T00:00:00.000Z",
  },
  {
    id: "A2",
    itemId: "ITEM-2",
    warehouseId: "WH-1",
    locationId: "LOC-2",
    lotNumber: "NONE",
    accountCode: "ACC-2",
    qualityStatus: "NORMAL",
    theoreticalQuantity: 7,
    countedQuantity: 6,
    differenceQuantity: -1,
    status: "REMANDED",
    memo: null,
    createdBy: "E002",
    createdAt: "2026-11-02T00:00:00.000Z",
  },
];

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.startsWith("/api/stock-audits")) return json(audits);
  return json([]);
});

beforeEach(() => {
  h.perms.isInventoryWfEnabled = false;
  h.perms.canCreate = true;
  h.perms.canUpdate = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  h.download.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function auditCalls() {
  return fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/stock-audits"));
}

describe("AuditHistoryPanel", () => {
  it("棚卸の一覧を表示し、差異は符号付きで出す", async () => {
    render(<AuditHistoryPanel />);
    expect(await screen.findByText("ITEM-1")).toBeTruthy();
    expect(screen.getByText("ITEM-2")).toBeTruthy();
    expect(screen.getByText("+2")).toBeTruthy();
    expect(screen.getByText("-1")).toBeTruthy();
    expect(screen.getByText("数え直し")).toBeTruthy();
    // 「🔴 差戻し」は状態タブにも出るため、行の中で確かめる
    expect(screen.getByRole("row", { name: /ITEM-2/ }).textContent).toContain("🔴 差戻し");
  });

  it("差戻しの行にだけ修正して再申請を出し、押すと行の棚卸IDと内容を onEdit へ渡す", async () => {
    const onEdit = vi.fn();
    render(<AuditHistoryPanel onEdit={onEdit} />);
    await screen.findByText("ITEM-2");
    const buttons = screen.getAllByRole("button", { name: "✏️ 修正して再申請" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onEdit).toHaveBeenCalledWith("A2", expect.objectContaining({ id: "A2", status: "REMANDED" }));
  });

  it("更新権限が無いと修正して再申請を出さない", async () => {
    h.perms.canUpdate = false;
    render(<AuditHistoryPanel onEdit={vi.fn()} />);
    await screen.findByText("ITEM-2");
    expect(screen.queryByRole("button", { name: "✏️ 修正して再申請" })).toBeNull();
  });

  it("承認機能が有効な間もCSVインポートは押せ、承認申請中で取り込む旨を表示する", async () => {
    h.perms.isInventoryWfEnabled = true;
    render(<AuditHistoryPanel />);
    await screen.findByText("ITEM-1");
    const importButton = screen.getByRole("button", { name: "📤 CSVインポート" }) as HTMLButtonElement;
    expect(importButton.disabled).toBe(false);
    expect(screen.getByText("承認機能が有効なため、CSV の伝票は承認申請中で取り込みます。承認されると在庫に反映されます")).toBeInTheDocument();
  });

  it("状態タブを選ぶと、その状態で一覧を取り直す", async () => {
    render(<AuditHistoryPanel />);
    await screen.findByText("ITEM-1");
    fireEvent.click(screen.getByRole("button", { name: "🟡 承認申請中" }));
    await waitFor(() => expect(auditCalls()).toContain("/api/stock-audits?status=UNAPPROVED"));
  });

  it("CSVダウンロードは現在の条件のURLを渡す", async () => {
    render(<AuditHistoryPanel />);
    await screen.findByText("ITEM-1");
    fireEvent.click(screen.getByRole("button", { name: "📥 CSVダウンロード" }));
    await waitFor(() => expect(h.download).toHaveBeenCalledWith("/api/stock-audits/csv-download"));
  });
});
