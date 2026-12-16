import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PaymentTable } from "./PaymentTable";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

// TSK-019: PaymentTable のテスト(支払一覧の表。行を押すと詳細、消込済みの支払は選択できない、前払の印、並べ替え、0件の表示を確かめる)

const pay = (overrides: Record<string, unknown> = {}) => ({
  id: "PM-1",
  mode: "PER_TRANSACTION",
  partnerId: "P-1",
  paymentDate: "2026-11-02T00:00:00.000Z",
  totalAmount: 12000,
  reconciliationStatus: "UNRECONCILED",
  paymentType: "NORMAL",
  ...overrides,
});

describe("PaymentTable: 行の内容", () => {
  it("件数・取引先名・支払日(時刻を除く)・税込金額・消込状況を出し、モードの名前を付ける", async () => {
    // PERF-13: 取引先の名前は表示中の支払の取引先だけ by-ids で読む
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([{ id: "P-1", name: "仕入先A" }])));
    render(
      <SwrTestWrapper>
        <PaymentTable payments={[pay()] as never} onOpenDetail={vi.fn()} />
      </SwrTestWrapper>,
    );
    expect(screen.getByText("該当 1 件")).toBeInTheDocument();
    expect(screen.getByText("都度支払")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("仕入先A")).toBeInTheDocument());
    expect(screen.getByText("2026-11-02")).toBeInTheDocument();
    expect(screen.getByText("¥12,000")).toBeInTheDocument();
    expect(screen.getByText("未消込")).toBeInTheDocument();
  });

  it("取引先が見つからなければ取引先の ID を出し、締め支払はそのモード名で出す", () => {
    render(
      <PaymentTable payments={[pay({ partnerId: "P-9", mode: "PERIODIC" })] as never} onOpenDetail={vi.fn()} />,
    );
    expect(screen.getByText("P-9")).toBeInTheDocument();
    expect(screen.getByText("締め支払")).toBeInTheDocument();
  });

  it("前払の支払には「前払」の印を出す", () => {
    render(<PaymentTable payments={[pay({ paymentType: "ADVANCE" })] as never} onOpenDetail={vi.fn()} />);
    expect(screen.getByText("前払")).toBeInTheDocument();
  });

  it("該当が無ければ、レコードが見つからないの文言を全列にまたがって出す", () => {
    render(<PaymentTable payments={[]} onOpenDetail={vi.fn()} />);
    const cell = screen.getByText("レコードが見つかりません。");
    expect(cell).toHaveAttribute("colspan", "7");
  });
});

describe("PaymentTable: 行の操作", () => {
  it("行を押しても、ボタンを押しても、その支払の詳細を開く", () => {
    const onOpenDetail = vi.fn();
    render(<PaymentTable payments={[pay()] as never} onOpenDetail={onOpenDetail} />);
    fireEvent.click(screen.getByText("PM-1"));
    fireEvent.click(screen.getByRole("button", { name: "詳細" }));
    expect(onOpenDetail).toHaveBeenNthCalledWith(1, "PM-1");
    expect(onOpenDetail).toHaveBeenNthCalledWith(2, "PM-1");
  });

  it("選択列を渡すと、消込完了の支払は選べず、その他は選択を切り替える。選択の操作では詳細を開かない", () => {
    const onOpenDetail = vi.fn();
    const onToggleSelectPayment = vi.fn();
    render(
      <PaymentTable
        payments={[pay(), pay({ id: "PM-2", reconciliationStatus: "RECONCILED" })] as never}
       
        onOpenDetail={onOpenDetail}
        selectedPaymentIds={["PM-1"]}
        onToggleSelectPayment={onToggleSelectPayment}
      />,
    );
    // 先頭は見出しの全選択欄。行の選択欄だけを見る
    const boxes = screen.getAllByRole("checkbox").slice(1) as HTMLInputElement[];
    expect(boxes[0]).toBeChecked();
    expect(boxes[0]).toBeEnabled();
    expect(boxes[1]).toBeDisabled();

    fireEvent.click(boxes[0]);
    expect(onToggleSelectPayment).toHaveBeenCalledWith("PM-1");
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it("選択列を渡さない時は、選択の列も出さず、空の行の表示は全7列にまたがる", () => {
    const { container } = render(<PaymentTable payments={[]} onOpenDetail={vi.fn()} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(container.querySelector("td[colspan]")).toHaveAttribute("colspan", "7");
  });

  it("選択列を渡すと、空の行の表示は全8列にまたがる", () => {
    const { container } = render(
      <PaymentTable payments={[]} onOpenDetail={vi.fn()} onToggleSelectPayment={vi.fn()} selectedPaymentIds={[]} />,
    );
    expect(container.querySelector("td[colspan]")).toHaveAttribute("colspan", "8");
  });
});

describe("PaymentTable: 並べ替え", () => {
  it("列見出しを押すと、その列の並べ替えを呼び、Shift を押していれば複合ソートとして渡す", () => {
    const onSortChange = vi.fn();
    render(
      <PaymentTable
        payments={[pay()] as never}
       
        onOpenDetail={vi.fn()}
        onSortChange={onSortChange}
        sortBy="paymentDate"
        sortDirection="asc"
      />,
    );
    const dateHeader = screen.getByText("支払日").closest("th")!;
    fireEvent.click(dateHeader);
    expect(onSortChange).toHaveBeenLastCalledWith("paymentDate", false);

    fireEvent.click(screen.getByText("合計金額 (税込)").closest("th")!, { shiftKey: true });
    expect(onSortChange).toHaveBeenLastCalledWith("totalAmount", true);
  });

  it("並べ替えの対象の列には、向きの印を出す", () => {
    render(
      <PaymentTable
        payments={[]}
       
        onOpenDetail={vi.fn()}
        onSortChange={vi.fn()}
        sortBy="paymentDate"
        sortDirection="desc"
      />,
    );
    expect(screen.getByText("支払日").closest("th")).toHaveTextContent("▼");
    expect(screen.getByText("支払コード").closest("th")).not.toHaveTextContent("▲");
  });
});
