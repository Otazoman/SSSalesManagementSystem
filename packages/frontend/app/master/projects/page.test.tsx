import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

const mockSearchParamsGet = vi.fn<(key: string) => string | null>(() => null);
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: mockSearchParamsGet }),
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

function fullPermissions(overrides: Record<string, unknown> = {}) {
  return { canCreate: true, canRead: true, canUpdate: true, canDelete: true, loading: false, ...overrides };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("MasterProjectsPage", () => {
  it("権限確認中はLoadingGateを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ ...fullPermissions(), loading: true });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("権限を確認中...")).toBeInTheDocument();
  });

  it("canRead:falseの場合はAccessDeniedInlineを表示する", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions({ canRead: false }));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<Page />);

    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("canRead:trueの場合は一覧を取得して表示する", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.toString().includes("/api/projects")) {
          return jsonResponse([{ id: "PJ-001", name: "サンプルPJ", memo: null, startDate: null, endDate: null, status: "active" }]);
        }
        return jsonResponse({});
      }),
    );
    const Page = await importPage();

    render(<Page />);

    await waitFor(() => expect(screen.getByText("PJ-001")).toBeInTheDocument());
    expect(screen.getByText("🗂️ プロジェクトマスタ")).toBeInTheDocument();
  });

  it("「新規個別登録・CSVインポート」クリックでフォームをモーダルで開き、✕で閉じる(REQ-024)", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());

    expect(screen.queryByText("新規個別プロジェクト登録")).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("新規個別プロジェクト登録");

    await userEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    expect(screen.queryByText("新規個別プロジェクト登録")).not.toBeInTheDocument();
  });

  it("canCreate:falseの場合は新規登録ボタンが無効になる", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions({ canCreate: false }));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());

    expect(
      screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }),
    ).toBeDisabled();
  });

  it("行クリックで編集フォームが開く", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.toString().includes("/api/projects")) {
          return jsonResponse([{ id: "PJ-001", name: "サンプルPJ", memo: null, startDate: null, endDate: null, status: "active" }]);
        }
        return jsonResponse({});
      }),
    );
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.getByText("PJ-001")).toBeInTheDocument());

    await userEvent.click(screen.getByText("PJ-001"));
    expect(screen.getByText("プロジェクト情報の編集")).toBeInTheDocument();
  });

  it("?editId=xxx で、状態を問わずそのプロジェクトの編集フォームを開く(BUG-097: 修正して再申請・伝票を開く)", async () => {
    mockSearchParamsGet.mockReturnValue("PJ-TMP");
    mockUsePagePermissions.mockReturnValue(fullPermissions({ isProjectWfEnabled: true, departments: [] }));
    const fetchMock = vi.fn(async (url: string) => {
      if (url.toString().includes("/api/projects")) {
        return jsonResponse([{ id: "PJ-TMP", name: "差戻しPJ", memo: null, startDate: null, endDate: null, status: "temporary" }]);
      }
      if (url.toString().includes("request-status")) return jsonResponse({ status: "REMANDED" });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const Page = await importPage();

    render(<Page />);
    await waitFor(() => expect(screen.getByText("プロジェクト情報の編集")).toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("id=PJ-TMP") && String(u).includes("status=all"))).toBe(true);
    expect(screen.getByRole("button", { name: "変更を申請" })).toBeEnabled();
    mockSearchParamsGet.mockReturnValue(null);
  });
});
