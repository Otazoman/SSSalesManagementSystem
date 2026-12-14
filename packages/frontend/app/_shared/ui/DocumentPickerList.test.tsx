import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import type { ReactElement } from "react";
import { DocumentPickerList, type PickerRow } from "./DocumentPickerList";

// BUG-162: 伝票を一覧から選ぶ画面の表示部品のテスト(番号・件名・取引先名・日付・金額、件数とページ送り、0件・読み込み中・失敗)

const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

const PARTNERS = [{ id: "P-1", name: "得意先A" }];

interface Doc {
  id: string;
  title: string | null;
  partnerId: string | null;
  date: string | null;
  amount: number | null;
}

const DOCS: Doc[] = [
  { id: "SO-0001", title: "製品X 納入", partnerId: "P-1", date: "2026-10-01", amount: 12000 },
  { id: "SO-0002", title: null, partnerId: "P-9", date: null, amount: null },
];

const toRow = (doc: Doc): PickerRow => ({ ...doc });

function baseProps(overrides: Partial<Parameters<typeof DocumentPickerList<Doc>>[0]> = {}) {
  return {
    items: DOCS,
    toRow,
    onSelect: vi.fn(),
    keyword: "",
    onKeywordChange: vi.fn(),
    loading: false,
    error: "",
    page: 1,
    totalPages: 1,
    total: 2,
    onPageChange: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DocumentPickerList: 1行の表示", () => {
  it("番号・件名・取引先名・日付・金額を出し、件名が無ければ「(件名なし)」と出す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(PARTNERS), { headers: { "Content-Type": "application/json" } })));
    renderWithSwr(<DocumentPickerList<Doc> {...baseProps()} />);

    const first = await screen.findByRole("button", { name: /SO-0001/ });
    expect(within(first).getByText("製品X 納入")).toBeInTheDocument();
    expect(within(first).getByText("得意先A")).toBeInTheDocument();
    expect(within(first).getByText("2026-10-01")).toBeInTheDocument();
    expect(within(first).getByText("¥12,000")).toBeInTheDocument();

    const second = screen.getByRole("button", { name: /SO-0002/ });
    expect(within(second).getByText("(件名なし)")).toBeInTheDocument();
  });

  it("取引先が見つからない時は取引先の ID を出す。値の無い日付・金額は出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(PARTNERS), { headers: { "Content-Type": "application/json" } })));
    renderWithSwr(<DocumentPickerList<Doc> {...baseProps()} />);

    const second = await screen.findByRole("button", { name: /SO-0002/ });
    expect(within(second).getByText("P-9")).toBeInTheDocument();
    expect(within(second).queryByText(/¥/)).not.toBeInTheDocument();
  });

  it("件名の無い種類の伝票(title を渡さない)では「(件名なし)」を出さない", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    renderWithSwr(
      <DocumentPickerList<Doc> {...baseProps({ toRow: (doc) => ({ id: doc.id, note: "受注 SO-1" }) })} />,
    );
    expect(screen.getByRole("button", { name: /SO-0002/ })).toBeInTheDocument();
    expect(screen.queryByText("(件名なし)")).not.toBeInTheDocument();
  });

  it("行を押すと、その項目で onSelect を呼ぶ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    const props = baseProps();
    renderWithSwr(<DocumentPickerList<Doc> {...props} />);

    fireEvent.click(screen.getByRole("button", { name: /SO-0001/ }));
    expect(props.onSelect).toHaveBeenCalledWith(DOCS[0]);
  });
});

describe("DocumentPickerList: 検索と件数・ページ送り", () => {
  it("検索欄の入力を onKeywordChange で通知する(案内文は「番号または件名で検索」)", () => {
    const props = baseProps();
    renderWithSwr(<DocumentPickerList<Doc> {...props} />);

    const input = screen.getByPlaceholderText("番号または件名で検索");
    fireEvent.change(input, { target: { value: "SO-2" } });
    expect(props.onKeywordChange).toHaveBeenCalledWith("SO-2");
  });

  it("件数とページを「1 / 5 ページ(全 93 件)」と出し、前へ・次へで onPageChange を呼ぶ", () => {
    const props = baseProps({ page: 2, totalPages: 5, total: 93 });
    renderWithSwr(<DocumentPickerList<Doc> {...props} />);

    expect(screen.getByText("2 / 5 ページ(全 93 件)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前へ" }));
    expect(props.onPageChange).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "次へ" }));
    expect(props.onPageChange).toHaveBeenCalledWith(3);
  });

  it("1ページ目では前へ、最後のページでは次へを押せない", () => {
    const { unmount } = renderWithSwr(<DocumentPickerList<Doc> {...baseProps({ page: 1, totalPages: 3, total: 45 })} />);
    expect(screen.getByRole("button", { name: "前へ" })).toBeDisabled();
    unmount();

    renderWithSwr(<DocumentPickerList<Doc> {...baseProps({ page: 3, totalPages: 3, total: 45 })} />);
    expect(screen.getByRole("button", { name: "次へ" })).toBeDisabled();
  });

  it("0件の時は既定の案内を出し、件数とページ送りは出さない", () => {
    renderWithSwr(<DocumentPickerList<Doc> {...baseProps({ items: [], total: 0, totalPages: 0 })} />);
    expect(screen.getByText("該当するデータはありません")).toBeInTheDocument();
    expect(screen.queryByText(/ページ\(全/)).not.toBeInTheDocument();
  });
});

describe("DocumentPickerList: 読み込み中と失敗", () => {
  it("読み込み中で一覧が無い時は「読み込み中...」を出す", () => {
    renderWithSwr(<DocumentPickerList<Doc> {...baseProps({ items: [], loading: true, total: 0 })} />);
    expect(screen.getByText("読み込み中...")).toBeInTheDocument();
  });

  it("読み込みに失敗した時はその旨を出す", () => {
    renderWithSwr(<DocumentPickerList<Doc> {...baseProps({ items: [], error: "伝票一覧の取得に失敗しました", total: 0 })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("伝票一覧の取得に失敗しました");
  });
});
