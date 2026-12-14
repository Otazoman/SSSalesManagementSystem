import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DealPreview } from "./DealPreview";

// TSK-019: DealPreview のテスト(商談の確認表示・時間の組み立て・面談者/タスク/見積/添付の件数と未登録の表示・閉じる)

function deal(overrides: Record<string, unknown> = {}) {
  return {
    id: "DL-1",
    partnerId: "P-1",
    partnerName: "見込み客A",
    title: "導入相談",
    status: "OPEN",
    dealDate: "2026-09-10",
    startTime: "10:00",
    endTime: "11:30",
    location: "本社会議室",
    ownerName: "営業太郎",
    ownerEmployeeNumber: "E-1",
    memo: "予算の話",
    attendees: [],
    tasks: [],
    quotes: [],
    attachments: [],
    ...overrides,
  };
}

describe("DealPreview: 基本の表示", () => {
  it("商談が無い時は何も出さない", () => {
    const { container } = render(<DealPreview previewDeal={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("商談名・取引先・状態・日時・場所・担当を出す", () => {
    render(<DealPreview previewDeal={deal() as never} onClose={vi.fn()} />);
    expect(screen.getByText("導入相談")).toBeInTheDocument();
    expect(screen.getByText("見込み客A")).toBeInTheDocument();
    expect(screen.getByText("商談中")).toBeInTheDocument();
    expect(screen.getByText("2026-09-10 10:00〜11:30")).toBeInTheDocument();
    expect(screen.getByText("本社会議室")).toBeInTheDocument();
    expect(screen.getByText("営業太郎")).toBeInTheDocument();
    expect(screen.getByText("予算の話")).toBeInTheDocument();
  });

  it("開始時刻が無い時は、時間を付けない", () => {
    render(<DealPreview previewDeal={deal({ startTime: null, endTime: null }) as never} onClose={vi.fn()} />);
    expect(screen.getByText("2026-09-10")).toBeInTheDocument();
  });

  it("無題・場所・担当が無い時は、代わりの表示を出す", () => {
    render(
      <DealPreview
        previewDeal={deal({ title: "", location: "", ownerName: null, memo: null, partnerName: null }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("(無題の商談)")).toBeInTheDocument();
    expect(screen.getByText("P-1")).toBeInTheDocument();
    expect(screen.getAllByText("未設定")).toHaveLength(2);
  });

  it("受注(成約)の商談は、その状態を出す", () => {
    render(<DealPreview previewDeal={deal({ status: "WON" }) as never} onClose={vi.fn()} />);
    expect(screen.getByText("受注(成約)")).toBeInTheDocument();
  });
});

describe("DealPreview: 面談者・タスク・見積・添付", () => {
  it("面談者は人数と種別を出し、登録が無ければ登録なしと出す", () => {
    render(
      <DealPreview
        previewDeal={deal({ attendees: [{ id: "a1", kind: "EMPLOYEE", name: "営業太郎", note: null }] }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("面談者(1名)")).toBeInTheDocument();
    expect(screen.getByText("(自社)")).toBeInTheDocument();
  });

  it("タスクは完了・未完了を出し、担当は名前を優先し、期限が無ければ期限なしと出す", () => {
    render(
      <DealPreview
        previewDeal={deal({
          tasks: [
            { id: "t1", title: "見積提出", isDone: true, dueDate: "2026-09-20", assigneeName: "営業太郎", assigneeEmployeeNumber: "E-1" },
            { id: "t2", title: "資料送付", isDone: false, dueDate: null, assigneeName: null, assigneeEmployeeNumber: "E-2" },
          ],
        }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("次回までのタスク(2件)")).toBeInTheDocument();
    expect(screen.getByText("完了")).toBeInTheDocument();
    expect(screen.getByText("未完了")).toBeInTheDocument();
    expect(screen.getByText("期限 2026-09-20 / 担当 営業太郎")).toBeInTheDocument();
    expect(screen.getByText("期限なし / 担当 E-2")).toBeInTheDocument();
  });

  it("紐づけ見積は番号と金額を出し、無ければなしと出す", () => {
    render(
      <DealPreview
        previewDeal={deal({ quotes: [{ id: "QT-1-1", title: "見積A", totalAmount: 12000 }] }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("紐づけ見積(1件)")).toBeInTheDocument();
    expect(screen.getByText("QT-1-1")).toBeInTheDocument();
    expect(screen.getByText("¥12,000")).toBeInTheDocument();
  });

  it("添付ファイルは件数と名前を出す", () => {
    render(
      <DealPreview
        previewDeal={deal({ attachments: [{ id: "A-1", fileName: "議事録.pdf" }] }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("添付ファイル(1件)")).toBeInTheDocument();
    expect(screen.getByText("📎 議事録.pdf")).toBeInTheDocument();
  });

  it("面談者・タスク・見積・添付が無い時は、それぞれ未登録の表示を出す", () => {
    render(<DealPreview previewDeal={deal() as never} onClose={vi.fn()} />);
    expect(screen.getByText("面談者(0名)")).toBeInTheDocument();
    expect(screen.getAllByText("登録なし")).toHaveLength(2);
    // 紐づけ見積と添付ファイルは、どちらも「なし」と出す
    expect(screen.getAllByText("なし")).toHaveLength(2);
  });
});

describe("DealPreview: 閉じる", () => {
  it("プレビューの閉じるを押すと、閉じる操作を呼ぶ", () => {
    const onClose = vi.fn();
    render(<DealPreview previewDeal={deal() as never} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "プレビューを閉じる" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// REQ-034: グループの欄。今見ている商談は「表示中」、他の商談は押すと切り替わる
describe("DealPreview: グループ(REQ-034)", () => {
  const groupDeals = [
    { id: "DL-1", title: "導入相談", dealDate: "2026-09-10", startTime: "10:00", status: "OPEN", partnerId: "P-1", partnerName: "見込み客A" },
    { id: "DL-2", title: "見積の説明", dealDate: "2026-09-12", startTime: null, status: "WON", partnerId: "P-2", partnerName: "見込み客B" },
  ];

  it("グループが無い時はグループの欄を出さない", () => {
    render(<DealPreview previewDeal={deal({ group: null, groupDeals: [] }) as never} onClose={vi.fn()} />);
    expect(screen.queryByText(/^商談グループ:/)).toBeNull();
  });

  it("グループの名前・件数と、グループの商談を並べる。今の商談は表示中で、他は押すと切り替える", () => {
    const onSelectDeal = vi.fn();
    render(
      <DealPreview
        previewDeal={deal({ group: { id: "G-1", name: "新規案件A" }, groupDeals }) as never}
        onClose={vi.fn()}
        onSelectDeal={onSelectDeal}
      />,
    );
    expect(screen.getByText("商談グループ: 新規案件A(2件)")).toBeInTheDocument();
    expect(screen.getByText("表示中")).toBeInTheDocument();
    expect(screen.getByText("見積の説明").closest("button")).not.toBeNull();
    expect(screen.getByText("見込み客B")).toBeInTheDocument();
    expect(screen.getByText("受注(成約)")).toBeInTheDocument();

    fireEvent.click(screen.getByText("見積の説明").closest("button") as HTMLButtonElement);
    expect(onSelectDeal).toHaveBeenCalledWith("DL-2");
  });

  it("切り替えの操作が無い時は、他の商談も押せない表示にする", () => {
    render(
      <DealPreview
        previewDeal={deal({ group: { id: "G-1", name: "新規案件A" }, groupDeals }) as never}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("見積の説明").closest("button")).toBeNull();
  });
});
