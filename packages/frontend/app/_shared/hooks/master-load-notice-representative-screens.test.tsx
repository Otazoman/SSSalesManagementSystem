// BUG-170: 選択肢のマスタが読めなかった時の通知(MasterLoadErrorNotice)を、残りの画面のうち
// 表の違う5画面(会計の仕訳ルール・申請履歴・分析の在庫・管理の部署・販売の商談グループ)で確認する。
// 失敗したマスタの表示名が通知に出ること、「再読み込み」で読み直して成功すると通知が消えることを見る。
import { describe, it, expect, vi, afterEach } from "vitest";
import type { ReactElement } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { MasterLoadErrorNotice } from "../ui/MasterLoadErrorNotice";
import { useJournalPostingRules } from "../../accounting/journal-rules/_hooks/useJournalPostingRules";
import { useWorkflowScreensAndUsers } from "../../workflow/_shared/useWorkflowScreensAndUsers";
import { useAnalyticsMasters } from "../../analytics/inventory/_hooks/useAnalyticsMasters";
import { useDepartmentSync } from "../../admin/departments/_hooks/useDepartmentSync";
import { useDealGroups } from "../../sales/deals/_hooks/useDealGroups";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** failPrefix で始まる読み込みだけ、最初の failTimes 回は失敗させる。失敗の回数を数える */
function stubApi(failPrefix: string, failTimes: number) {
  let failCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method && init.method !== "GET") return json({ message: "ok" });
      if (url.startsWith(failPrefix)) {
        failCalls += 1;
        return failCalls <= failTimes ? json({ message: "取得に失敗しました" }, 500) : json([]);
      }
      return json([]);
    }),
  );
  return { failCalls: () => failCalls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function JournalRulesScreen() {
  const rules = useJournalPostingRules(true);
  return <MasterLoadErrorNotice failures={rules.masterLoadFailures} />;
}

function WorkflowHistoriesScreen() {
  const masters = useWorkflowScreensAndUsers(true);
  return <MasterLoadErrorNotice failures={masters.masterLoadFailures} />;
}

function AnalyticsInventoryScreen() {
  const masters = useAnalyticsMasters(true);
  return <MasterLoadErrorNotice failures={masters.masterLoadFailures} />;
}

function DepartmentsScreen() {
  const sync = useDepartmentSync({
    filterStatus: "active",
    targetDate: "2026-12-15",
    canRead: true,
    loadingPermissions: false,
  });
  return <MasterLoadErrorNotice failures={sync.masterLoadFailures} />;
}

function DealGroupsScreen() {
  const groups = useDealGroups(true);
  return <MasterLoadErrorNotice failures={groups.masterLoadFailures} />;
}

function renderScreen(ui: ReactElement) {
  return render(<SwrTestWrapper>{ui}</SwrTestWrapper>);
}

/** 失敗 → 通知(表示名つき)→ 再読み込みで読み直し → 成功で通知が消える、までを確かめる */
async function expectNoticeThenRetry(
  ui: ReactElement,
  label: string,
  api: { failCalls: () => number },
) {
  renderScreen(ui);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(`次のマスタを読み込めませんでした: ${label}。`);

  fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));

  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(api.failCalls()).toBe(2);
}

describe("BUG-170 残りの画面: マスタの読み込み失敗の通知と再読み込み", () => {
  it("会計・仕訳ルール: 税区分マスタが失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi("/api/tax-categories", 1);
    await expectNoticeThenRetry(<JournalRulesScreen />, "税区分マスタ", api);
  });

  it("申請履歴: ユーザーマスタ(申請者の選択肢)が失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi("/api/users", 1);
    await expectNoticeThenRetry(<WorkflowHistoriesScreen />, "ユーザーマスタ", api);
  });

  it("分析・在庫: 倉庫マスタが失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi("/api/warehouses", 1);
    await expectNoticeThenRetry(<AnalyticsInventoryScreen />, "倉庫マスタ", api);
  });

  it("管理・部署: 部署マスタが失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi("/api/departments", 1);
    await expectNoticeThenRetry(<DepartmentsScreen />, "部署マスタ", api);
  });

  it("販売・商談グループ: 商談グループの一覧が失敗すると通知が出て、再読み込みで読み直す", async () => {
    const api = stubApi("/api/sales-deals/groups", 1);
    await expectNoticeThenRetry(<DealGroupsScreen />, "商談グループマスタ", api);
  });

  it("マスタが正常に読めていれば通知は出ない(仕訳ルール)", async () => {
    stubApi("/api/tax-categories", 0);
    renderScreen(<JournalRulesScreen />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("分析・在庫の hook: 失敗した倉庫マスタの表示名が masterLoadFailures に入る", async () => {
    stubApi("/api/warehouses", 5);
    const { result } = renderHook(() => useAnalyticsMasters(true), { wrapper: SwrTestWrapper });
    await waitFor(() =>
      expect(result.current.masterLoadFailures.map((f) => f.label)).toEqual(["倉庫マスタ"]),
    );
    expect(result.current.warehouses).toEqual([]);
  });
});
