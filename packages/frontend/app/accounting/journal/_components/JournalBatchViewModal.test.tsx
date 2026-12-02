// TSK-019: JournalBatchViewModal のテスト(取得・訂正チェーンの見出し・エラー表示・科目名の取得失敗時の扱い)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";

const render = (ui: Parameters<typeof rtlRender>[0]) => rtlRender(ui, { wrapper: SwrTestWrapper });

const mockApiFetch = vi.fn();
vi.mock("../../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

const mockPairTable = vi.fn();
vi.mock("../../_components/JournalPairTable", () => ({
  JournalPairTable: (props: { pairs: unknown[]; accountNames: Record<string, string> }) => {
    mockPairTable(props);
    return <div data-testid="pair-table">{props.pairs.length}組</div>;
  },
}));

async function importModal() {
  const mod = await import("./JournalBatchViewModal");
  return mod.JournalBatchViewModal;
}

function batch(id: string, type: string, description: string) {
  return {
    id,
    type,
    entryDate: "2026-09-09T00:00:00.000Z",
    description,
    memo: null,
    pairs: [{ debitAccountCode: "1101" }],
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("JournalBatchViewModal", () => {
  it("取得中は読み込み表示を出す", async () => {
    mockApiFetch.mockImplementation(() => new Promise(() => {}));
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    expect(screen.getByText("読み込み中...")).toBeInTheDocument();
  });

  it("仕訳を1件表示し、計上日(YYYY-MM-DD)・摘要・組の件数を出す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [{ code: "1101", name: "売掛金" }];
      return { chain: [batch("B-1", "ORIGINAL", "売上計上")] };
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    expect(await screen.findByText("計上日 2026-09-09")).toBeInTheDocument();
    expect(screen.getByText("売上計上")).toBeInTheDocument();
    expect(screen.getByTestId("pair-table")).toHaveTextContent("1組");
    expect(screen.getByText("B-1")).toBeInTheDocument();
    // 訂正がない仕訳は種別の見出しも訂正の説明も出さない
    expect(screen.queryByText("元の仕訳")).not.toBeInTheDocument();
    expect(screen.queryByText(/この仕訳は訂正されています/)).not.toBeInTheDocument();
  });

  it("訂正チェーンがあるときは種別ラベルと訂正の説明を出す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      return {
        chain: [
          batch("B-1", "ORIGINAL", "元"),
          batch("B-2", "REVERSAL", "反対"),
          batch("B-3", "CORRECTION", "訂正"),
        ],
      };
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    expect(await screen.findByText("元の仕訳")).toBeInTheDocument();
    expect(screen.getByText("反対仕訳")).toBeInTheDocument();
    expect(screen.getByText("訂正仕訳")).toBeInTheDocument();
    expect(screen.getByText("この仕訳は訂正されています。元の仕訳・反対仕訳・訂正仕訳の順に表示します。")).toBeInTheDocument();
  });

  it("計上日が不正な値でも画面は落ちず、その値をそのまま出す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      return { chain: [{ ...batch("B-1", "ORIGINAL", "売上"), entryDate: "不正な日付" }] };
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    expect(await screen.findByText("計上日 不正な日付")).toBeInTheDocument();
    expect(screen.getByText("売上")).toBeInTheDocument();
  });

  it("メモがあれば表示する", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      return { chain: [{ ...batch("B-1", "ORIGINAL", "売上"), memo: "月末調整" }] };
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    expect(await screen.findByText("メモ: 月末調整")).toBeInTheDocument();
  });

  it("科目名の取得に成功すると科目コード→科目名の対応をテーブルに渡す", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [{ code: "1101", name: "売掛金" }];
      return { chain: [batch("B-1", "ORIGINAL", "売上")] };
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-1" onClose={vi.fn()} />);

    await screen.findByTestId("pair-table");
    await waitFor(() =>
      expect(mockPairTable.mock.calls.at(-1)?.[0].accountNames).toEqual({ "1101": "売掛金" }),
    );
    expect(mockApiFetch.mock.calls.some((c) => String(c[0]) === "/api/accounts?status=active")).toBe(true);
  });

  it("仕訳の取得に失敗したらエラーを表示する", async () => {
    mockApiFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/accounts")) return [];
      throw new Error("仕訳が見つかりません");
    });
    const JournalBatchViewModal = await importModal();

    render(<JournalBatchViewModal batchId="B-9" onClose={vi.fn()} />);

    expect(await screen.findByText("仕訳が見つかりません")).toBeInTheDocument();
  });
});
