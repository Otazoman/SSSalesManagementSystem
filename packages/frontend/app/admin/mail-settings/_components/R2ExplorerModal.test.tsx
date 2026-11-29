// TSK-019: R2ExplorerModal のテスト(バケット切替・フォルダ移動・ファイル選択・閉じる操作と、取得結果の表示を確かめる)
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { R2ExplorerModal } from "./R2ExplorerModal";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const rootData = {
  currentPrefix: "",
  parentPrefix: null,
  items: [
    { name: "fonts", path: "fonts/", type: "folder" },
    { name: "company_logo.png", path: "company/company_logo.png", type: "file" },
  ],
};

const fontsData = {
  currentPrefix: "fonts/",
  parentPrefix: "",
  items: [{ name: "company_fonts.ttf", path: "fonts/company_fonts.ttf", type: "file" }],
};

function stubFetch(handler?: (url: string) => Response) {
  const fetchSpy = vi.fn(async (url: string) => {
    if (handler) return handler(url);
    if (url.includes("prefix=fonts%2F")) return jsonResponse(fontsData);
    return jsonResponse(rootData);
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

function setup(props: Partial<Parameters<typeof R2ExplorerModal>[0]> = {}) {
  const onClose = vi.fn();
  const onSelectPath = vi.fn();
  render(
    <R2ExplorerModal
      onClose={onClose}
      selectedR2Path=""
      onSelectPath={onSelectPath}
      {...props}
    />,
  );
  return { onClose, onSelectPath };
}

beforeEach(() => {
  stubFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("R2ExplorerModal", () => {
  it("表示時にSystemバケットのルートを取得して一覧を表示する", async () => {
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () => jsonResponse(rootData));
    vi.stubGlobal("fetch", fetchSpy);
    setup();

    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/mail-settings/r2-explorer?prefix=&bucket=system");
    expect(screen.getByText("fonts")).toBeInTheDocument();
    expect(screen.getByText("(ルート直下)")).toBeInTheDocument();
  });

  it("ルートでは親ディレクトリへの移動ボタンを表示しない", async () => {
    setup();
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());
    expect(screen.queryByText(".. (親ディレクトリへ)")).not.toBeInTheDocument();
  });

  it("フォルダの「開く」で配下を取得し、親ディレクトリへ戻れる", async () => {
    setup();
    await waitFor(() => expect(screen.getByText("fonts")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "開く 📂" }));
    await waitFor(() => expect(screen.getByText("company_fonts.ttf")).toBeInTheDocument());
    expect(screen.getByText("fonts/")).toBeInTheDocument();

    await userEvent.click(screen.getByText(".. (親ディレクトリへ)").closest("button") as HTMLElement);
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());
  });

  it("ファイルの「選択」でパスを通知してモーダルを閉じる", async () => {
    const { onClose, onSelectPath } = setup();
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "選択 📌" }));
    expect(onSelectPath).toHaveBeenCalledWith("company/company_logo.png");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("バケットを切り替えるとquotesのルートを取得し、表示パスを更新する", async () => {
    const fetchSpy = stubFetch();
    setup();
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: /Quotes 見積データ/ }));
    await waitFor(() =>
      expect(fetchSpy).toHaveBeenLastCalledWith(
        "/api/mail-settings/r2-explorer?prefix=&bucket=quotes",
        expect.anything(),
      ),
    );
    expect(screen.getByText("[my-erp-quotes]")).toBeInTheDocument();
  });

  it("空のディレクトリでは空の旨を表示する", async () => {
    stubFetch(() => jsonResponse({ currentPrefix: "", parentPrefix: null, items: [] }));
    setup();
    await waitFor(() => expect(screen.getByText("空のディレクトリ")).toBeInTheDocument());
  });

  it("取得に失敗した場合は一覧を更新せず空のディレクトリ表示のままにする", async () => {
    stubFetch(() => jsonResponse({ message: "error" }, 500));
    setup();
    await waitFor(() => expect(screen.getByText("空のディレクトリ")).toBeInTheDocument());
  });

  it("直接指定の入力はonSelectPathに値を渡す", async () => {
    const { onSelectPath } = setup({ selectedR2Path: "" });
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());
    await userEvent.type(screen.getByDisplayValue(""), "a");
    expect(onSelectPath).toHaveBeenCalledWith("a");
  });

  it("✕と閉じるボタンでonCloseを呼ぶ", async () => {
    const { onClose } = setup();
    await waitFor(() => expect(screen.getByText("company_logo.png")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "✕" }));
    await userEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
