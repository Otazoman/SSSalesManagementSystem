import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor, type RenderOptions } from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
// 読み込みは SWR のため、テストごとにキャッシュを分けた SWR の包みの中で描画する
const render = (ui: ReactElement, options?: RenderOptions) =>
  rtlRender(ui, { wrapper: SwrTestWrapper, ...options });

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

const mockUsePermissionContext = vi.fn();
vi.mock("../../_shared/app/permission-context", () => ({
  usePermissionContext: () => mockUsePermissionContext(),
}));

async function importPage() {
  const mod = await import("./page");
  return mod.default;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.toString().includes("/api/company-settings")) {
      return jsonResponse({});
    }
    if (url.toString().includes("/api/permissions/screens")) {
      return jsonResponse([]);
    }
    if (url.toString().includes("/api/users")) {
      return jsonResponse([]);
    }
    return handler(url.toString(), init);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

beforeEach(() => {
  mockUsePermissionContext.mockReturnValue({ user: { id: "user-1" } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("WorkflowTasksPage", () => {
  it("権限確認中はLoadingGateを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, canUpdate: false, loading: true });
    mockFetch(() => jsonResponse([]));
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("権限を確認中...")).toBeInTheDocument();
  });

  it("canRead:falseの場合はAccessDeniedInlineを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: false, canUpdate: false, loading: false });
    mockFetch(() => jsonResponse([]));
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("canRead:trueの場合は見出しと未決済タスク一覧を表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: true, canUpdate: true, loading: false });
    mockFetch(() => jsonResponse([{ logId: "L1", targetName: "個", createdAt: "2026-01-01" }]));
    const Page = await importPage();

    render(<Page />);

    expect(
      screen.getByText("📥 承認タスク管理(未処理・判定)"),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("個")).toBeInTheDocument());
  });

  it("tasksが0件の場合はBulkActionPanelを表示しない", async () => {
    mockUsePagePermissions.mockReturnValue({ canRead: true, canUpdate: true, loading: false });
    mockFetch(() => jsonResponse([]));
    const Page = await importPage();

    render(<Page />);

    await waitFor(() =>
      expect(
        screen.getByText("現在、あなた宛ての未決済承認タスクはありません。📥"),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "🚀 一括承認する" })).not.toBeInTheDocument();
  });

  it("チェックボックス選択後、一括承認を実行するとmy-pendingを再取得する", async () => {
    const fetchSpy = mockFetch((url) => {
      if (url.includes("/api/workflow-tasks/bulk-approve")) {
        return jsonResponse({ success: true, message: "1 件を承認しました。", completedCount: 1, nextStepCount: 0, nextStepRoles: [] });
      }
      return jsonResponse([{ logId: "L1", targetName: "個", createdAt: "2026-01-01" }]);
    });
    vi.stubGlobal("confirm", vi.fn(() => true));
    const Page = await importPage();

    render(<Page />);

    await waitFor(() => expect(screen.getByText("個")).toBeInTheDocument());
    const rowCheckbox = screen.getAllByRole("checkbox")[1];
    await userEvent.click(rowCheckbox);
    await userEvent.click(screen.getByRole("button", { name: "🚀 一括承認する" }));

    await waitFor(() => expect(screen.getByText("1 件を承認しました。")).toBeInTheDocument());
    expect(
      fetchSpy.mock.calls.filter((c) => c[0].toString().includes("/api/workflow-tasks/my-pending"))
        .length,
    ).toBe(2);
  });

  // PERF-12: 選択はページをまたいで保持される(2ページ目で選んだ行と1ページ目の行を、まとめて一括承認する)
  it("ページをまたいで選択し、一括承認は両ページの行をまとめて送る", async () => {
    const page1 = [
      { logId: "L1", targetName: "行1", createdAt: "2026-01-01" },
      { logId: "L2", targetName: "行2", createdAt: "2026-01-01" },
    ];
    const page2 = [{ logId: "L3", targetName: "行3", createdAt: "2026-01-01" }];
    const fetchSpy = mockFetch((url) => {
      if (url.includes("/api/workflow-tasks/bulk-approve")) {
        return jsonResponse({ success: true, message: "ok", completedCount: 1, nextStepCount: 0, nextStepRoles: [] });
      }
      const page = Number(new URL(url, "http://localhost").searchParams.get("page") ?? "1");
      return jsonResponse({
        data: page === 2 ? page2 : page1,
        pagination: { page, limit: 2, total: 3, totalPages: 2 },
      });
    });
    vi.stubGlobal("confirm", vi.fn(() => true));
    mockUsePagePermissions.mockReturnValue({ canRead: true, canUpdate: true, loading: false });
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.getByText("行1")).toBeInTheDocument());

    const rowBoxes = () => screen.getAllByRole("checkbox", { name: "この申請を選択" });
    await userEvent.click(rowBoxes()[0]); // L1
    expect(screen.getByText("1件選択中")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "次へ" }));
    await waitFor(() => expect(screen.getByText("行3")).toBeInTheDocument());
    // 2ページ目に移っても1ページ目の選択は残っている
    expect(screen.getByText("1件選択中")).toBeInTheDocument();

    await userEvent.click(rowBoxes()[0]); // L3
    expect(screen.getByText("2件選択中")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "🚀 一括承認する" }));
    await waitFor(() => {
      const sent = fetchSpy.mock.calls
        .filter((c) => c[0].toString().includes("/api/workflow-tasks/bulk-approve"))
        .flatMap((c) => (JSON.parse(String(c[1]?.body)) as { logIds: string[] }).logIds);
      expect(sent.sort()).toEqual(["L1", "L3"]);
    });
  });

  it("このページを全選択は、今のページの行だけを選ぶ", async () => {
    const page1 = [
      { logId: "L1", targetName: "行1", createdAt: "2026-01-01" },
      { logId: "L2", targetName: "行2", createdAt: "2026-01-01" },
    ];
    mockFetch((url) => {
      const page = Number(new URL(url, "http://localhost").searchParams.get("page") ?? "1");
      return jsonResponse({
        data: page === 2 ? [{ logId: "L3", targetName: "行3", createdAt: "2026-01-01" }] : page1,
        pagination: { page, limit: 2, total: 3, totalPages: 2 },
      });
    });
    mockUsePagePermissions.mockReturnValue({ canRead: true, canUpdate: true, loading: false });
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.getByText("行1")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("checkbox", { name: "このページを全選択" }));
    expect(screen.getByText("2件選択中")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "このページを全選択" })).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "選択を解除" }));
    expect(screen.queryByText(/件選択中/)).not.toBeInTheDocument();
  });
});
