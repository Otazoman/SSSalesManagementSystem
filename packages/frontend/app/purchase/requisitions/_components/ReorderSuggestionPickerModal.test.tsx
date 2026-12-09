import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import type { ReactElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReorderSuggestionPickerModal } from "./ReorderSuggestionPickerModal";

// TSK-019: ReorderSuggestionPickerModal のテスト(発注点/安全在庫の候補から購買申請へ明細をコピーするモーダル)
// 候補の選択・数量の変更・0件や未選択のエラー・コピーの内容を確かめる。

const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const candidate = (overrides: Record<string, unknown> = {}) => ({
  id: "C-1",
  itemId: "I-1",
  itemName: "部品A",
  warehouseName: "本社倉庫",
  currentStock: 3,
  reorderPoint: 10,
  suggestedQuantity: 7,
  baseUnitCode: "PCS",
  taxCategoryCode: "T10",
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ReorderSuggestionPickerModal: 候補の表示と選択", () => {
  it("候補を表で出し、最初は全部選ばれていて、提案数量を入れる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([candidate(), candidate({ id: "C-2", itemId: "I-2", itemName: "", suggestedQuantity: 4 })])));
    renderWithSwr(<ReorderSuggestionPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);

    expect(await screen.findByText("部品A")).toBeInTheDocument();
    expect(screen.getByText("I-2")).toBeInTheDocument(); // 品目名が無ければ品目 ID を出す
    const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(checkboxes.map((c) => c.checked)).toEqual([true, true]);
    expect(screen.getAllByRole("spinbutton").map((i) => (i as HTMLInputElement).value)).toEqual(["7", "4"]);
  });

  it("チェックを外すと、その行の数量を編集できなくなる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([candidate()])));
    renderWithSwr(<ReorderSuggestionPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    await screen.findByText("部品A");

    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("spinbutton")).toBeDisabled();
  });

  it("候補が無いと、発注点を下回る品目が無いことを出し、コピーのボタンは押せない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([])));
    renderWithSwr(<ReorderSuggestionPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);

    expect(await screen.findByText(/現在、発注点を下回っている品目はありません/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "購買申請フォームへ内容をコピー" })).toBeDisabled();
  });

  it("取得に失敗したら、そのエラーを出す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "候補の取得が混み合っています" }, 503)));
    renderWithSwr(<ReorderSuggestionPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("⚠️ 候補の取得が混み合っています")).toBeInTheDocument();
  });
});

describe("ReorderSuggestionPickerModal: コピー", () => {
  it("未選択のままコピーすると、選択を促すエラーを出し、フォームへは渡さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([candidate()])));
    const onPrefill = vi.fn();
    renderWithSwr(<ReorderSuggestionPickerModal onClose={vi.fn()} onPrefill={onPrefill} />);
    await screen.findByText("部品A");

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "購買申請フォームへ内容をコピー" }));
    expect(await screen.findByText("⚠️ 明細を1件以上選択してください")).toBeInTheDocument();
    expect(onPrefill).not.toHaveBeenCalled();
  });

  it("選んだ明細を、編集した数量と発注点の品目情報つきでフォームへ渡し、モーダルを閉じる", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([candidate(), candidate({ id: "C-2", itemId: "I-2", itemName: "部品B", suggestedQuantity: 4 })])));
    const onPrefill = vi.fn();
    const onClose = vi.fn();
    renderWithSwr(<ReorderSuggestionPickerModal onClose={onClose} onPrefill={onPrefill} />);
    await screen.findByText("部品A");

    // 2行目は外し、1行目の数量を 9 にする
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "購買申請フォームへ内容をコピー" }));

    expect(onPrefill).toHaveBeenCalledWith({
      title: "発注点補充(品目1件)",
      memo: "(発注点/安全在庫による自動提案)",
      items: [
        {
          itemId: "I-1",
          itemName: "部品A",
          inputType: "MASTER",
          quantity: 9,
          estimatedUnitPrice: 0,
          unitCode: "PCS",
          taxCategoryCode: "T10",
          memo: null,
        },
      ],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("✕ で閉じると、フォームへは渡さずに onClose だけ呼ぶ", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json([candidate()])));
    const onPrefill = vi.fn();
    const onClose = vi.fn();
    renderWithSwr(<ReorderSuggestionPickerModal onClose={onClose} onPrefill={onPrefill} />);
    await screen.findByText("部品A");

    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onPrefill).not.toHaveBeenCalled();
  });
});
