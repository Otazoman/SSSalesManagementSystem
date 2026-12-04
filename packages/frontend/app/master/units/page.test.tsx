import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SwrTestWrapper } from "../../_shared/data/swr-test-wrapper";
import { unitListFixture } from "./_test-support/unit-api-fixtures";

const mockUsePagePermissions = vi.fn();
vi.mock("../../_shared/app/use-page-permission", () => ({
  usePagePermissions: () => mockUsePagePermissions(),
}));

const mockSearchParamsGet = vi.fn<(key: string) => string | null>(() => null);
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: mockSearchParamsGet }),
}));

// page.tsxをdynamic importする(next/navigationのmockがhoistされた後に読み込ませるため)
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

function fullPermissions(overrides: Partial<ReturnType<typeof basePermissions>> = {}) {
  return { ...basePermissions(), ...overrides };
}

function basePermissions() {
  return {
    canCreate: true,
    canRead: true,
    canUpdate: true,
    canDelete: true,
    loading: false,
    isUnitWfEnabled: false,
  };
}

beforeEach(() => {
  mockSearchParamsGet.mockReturnValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("AdminUnitsPage(units)", () => {
  it("権限確認中はLoadingGateを表示する", async () => {
    mockUsePagePermissions.mockReturnValue({ ...basePermissions(), loading: true });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    expect(screen.getByText("権限を確認中...")).toBeInTheDocument();
  });

  it("canRead:falseの場合はAccessDeniedInlineを表示する", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions({ canRead: false }));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    expect(screen.getByText("🔒 この画面を閲覧する権限がありません")).toBeInTheDocument();
  });

  it("canRead:trueの場合は一覧を取得して表示する", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.toString().includes("/api/company-settings")) {
          return jsonResponse({ is_pagination_enabled: false });
        }
        if (url.toString().includes("/api/units")) {
          return jsonResponse(unitListFixture([{ code: "PCS", name: "個", status: "active" }]));
        }
        return jsonResponse({});
      }),
    );
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    await waitFor(() => expect(screen.getByText("PCS")).toBeInTheDocument());
    expect(screen.getByText("📐 単位マスタ")).toBeInTheDocument();
  });

  it("「新規個別登録・CSVインポート」クリックでフォームをモーダルで開き、✕で閉じる(REQ-024)", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());

    expect(screen.queryByText("新規個別単位登録")).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("新規個別単位登録");

    await userEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));
    expect(screen.queryByText("新規個別単位登録")).not.toBeInTheDocument();
  });

  it("入力した後に✕で閉じる時は破棄の確認を出し、続けるなら閉じない(REQ-024)", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }));
    await userEvent.type(screen.getByPlaceholderText("例: PCS, KG, M"), "BOX");
    await userEvent.click(screen.getByRole("button", { name: "ダイアログを閉じる" }));

    expect(confirmSpy).toHaveBeenCalledWith("保存していない編集を破棄しますか？");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    confirmSpy.mockRestore();
  });

  it("登録に成功したらモーダルを閉じて一覧にメッセージを出す。失敗したらモーダルの中にエラーを出して閉じない(REQ-024)", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    let failRegister = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.toString().includes("/api/units/register") && init?.method === "POST") {
          return failRegister ? jsonResponse({ message: "既に登録されています" }, 400) : jsonResponse({ success: true });
        }
        return jsonResponse([]);
      }),
    );
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }));
    await userEvent.type(screen.getByPlaceholderText("例: PCS, KG, M"), "BOX");
    await userEvent.type(screen.getByPlaceholderText("例: 個, キログラム"), "箱");

    await userEvent.click(screen.getByRole("button", { name: "登録" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("既に登録されています"));

    failRegister = false;
    await userEvent.click(screen.getByRole("button", { name: "登録" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("単位を新規登録しました")).toBeInTheDocument();
  });

  it("canCreate:falseの場合は新規登録ボタンが無効になる", async () => {
    mockUsePagePermissions.mockReturnValue(fullPermissions({ canCreate: false }));
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);
    await waitFor(() => expect(screen.queryByText("読み込み中...")).not.toBeInTheDocument());

    expect(
      screen.getByRole("button", { name: "➕ 新規個別登録・CSVインポート" }),
    ).toBeDisabled();
  });

  it("?editId=xxxがある場合は該当単位の編集フォームを自動で開く", async () => {
    mockSearchParamsGet.mockReturnValue("PCS");
    mockUsePagePermissions.mockReturnValue(fullPermissions());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.toString().includes("/api/units")) {
          return jsonResponse(unitListFixture([{ code: "PCS", name: "個", status: "active" }]));
        }
        return jsonResponse({});
      }),
    );
    const Page = await importPage();

    render(<SwrTestWrapper><Page /></SwrTestWrapper>);

    await waitFor(() => expect(screen.getByText("単位情報の編集")).toBeInTheDocument());
  });
});
