import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import type { ReactElement } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PurchaseOrderPickerModal } from "./PurchaseOrderPickerModal";

// TSK-019: PurchaseOrderPickerModal のテスト(過去の承認済み発注から再発注の購買申請を作るモーダル(発注を選ぶ → 明細を選ぶ の2ステップ))
// 検索・明細の選択と数量・フォームへ渡す内容・発注の選び直しを確かめる。

const renderWithSwr = (ui: ReactElement) => render(ui, { wrapper: SwrTestWrapper });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const order = { id: "PO-1", title: "夏の備品", partnerId: "P-1", projectId: "PJ-1", totalAmount: 5500 };
const detail = {
  items: [
    { id: "POI-1", itemId: "I-1", itemName: "部品A", quantity: 3, unitPrice: 500, inputType: "MASTER", memo: "至急", unitCode: "PCS", taxCategoryCode: "T10" },
    { id: "POI-2", itemId: "", itemName: "手入力品", quantity: 1, unitPrice: 1000, inputType: "DIRECT", memo: null, unitCode: null, taxCategoryCode: null },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function routeFetch(orders: unknown = [order]) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      // 一覧 API は {data, pagination} で返す(1ページ20件)
      if (String(url).startsWith("/api/purchase-orders?")) {
        const items = Array.isArray(orders) ? orders : ((orders as { data?: unknown[] }).data ?? []);
        return json({ data: items, pagination: { page: 1, limit: 20, total: items.length, totalPages: items.length ? 1 : 0 } });
      }
      if (String(url) === "/api/purchase-orders/PO-1") return json(detail);
      return json({}, 404);
    }),
  );
  return calls;
}

describe("PurchaseOrderPickerModal: 発注を選ぶ", () => {
  it("承認済みの発注だけを取得して一覧に出し、0件なら見つからない旨を出す", async () => {
    const calls = routeFetch();
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("夏の備品")).toBeInTheDocument();
    const listUrl = calls.find((u) => u.startsWith("/api/purchase-orders?")) ?? "";
    expect(listUrl).toContain("/api/purchase-orders?status=APPROVED");
    expect(listUrl).toContain("page=1");
    expect(listUrl).toContain("limit=20");
    expect(screen.getByText("¥5,500")).toBeInTheDocument();
  });

  it("一覧の応答(data と pagination)の発注を出す", async () => {
    routeFetch({ data: [order] });
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("夏の備品")).toBeInTheDocument();
  });

  it("承認済みの発注が無ければ、その旨を出す", async () => {
    routeFetch([]);
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("該当するデータはありません")).toBeInTheDocument();
  });

  it("一覧の応答が配列でも data でもない形のときは、画面を落とさず「見つかりません」を出す", async () => {
    routeFetch({});
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("該当するデータはありません")).toBeInTheDocument();
  });

  it("合計金額が無い発注は金額を出さない(値の無い項目は出さない)", async () => {
    routeFetch([{ ...order, totalAmount: undefined }]);
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    expect(await screen.findByText("夏の備品")).toBeInTheDocument();
    expect(screen.queryByText(/¥/)).not.toBeInTheDocument();
  });

  it("検索語を入れると、keyword を付けて取り直す(入力の後で待ってから)", async () => {
    const calls = routeFetch();
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    await screen.findByText("夏の備品");

    fireEvent.change(screen.getByPlaceholderText("番号または件名で検索"), { target: { value: "夏 備品" } });
    await waitFor(() =>
      expect(
        calls
          .filter((u) => u.startsWith("/api/purchase-orders?"))
          .map((u) => new URL(u, "http://localhost").searchParams)
          .some((params) => params.get("keyword") === "夏 備品" && params.get("page") === "1"),
      ).toBe(true),
    );
  });
});

describe("PurchaseOrderPickerModal: 明細を選ぶとフォームへ渡す", () => {
  async function openItems() {
    routeFetch();
    const props = { onClose: vi.fn(), onPrefill: vi.fn() };
    renderWithSwr(<PurchaseOrderPickerModal {...props} />);
    fireEvent.click(await screen.findByText("夏の備品"));
    await screen.findByText("部品A");
    return props;
  }

  it("発注を選ぶと明細の一覧に変わり、タイトルに発注番号を出す", async () => {
    await openItems();
    expect(screen.getByText("🔁 過去の発注から再発注を作成 (PO-1)")).toBeInTheDocument();
    expect(screen.getByText("手入力品")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(true);
  });

  it("選んだ明細と編集した数量を、発注の取引先・プロジェクトつきで渡し、モーダルを閉じる", async () => {
    const props = await openItems();
    fireEvent.click(screen.getAllByRole("checkbox")[1]); // 手入力品は外す
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "購買申請フォームへ内容をコピー" }));

    expect(props.onPrefill).toHaveBeenCalledWith({
      title: "夏の備品の再発注",
      memo: "(再発注元: 発注 PO-1)",
      partnerId: "P-1",
      partnerInputType: "MASTER",
      projectId: "PJ-1",
      items: [
        {
          itemId: "I-1",
          itemName: "部品A",
          inputType: "MASTER",
          quantity: 5,
          estimatedUnitPrice: 500,
          memo: "至急",
          unitCode: "PCS",
          taxCategoryCode: "T10",
        },
      ],
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("明細を1つも選ばないままコピーすると、エラーを出し、フォームへは渡さない", async () => {
    const props = await openItems();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    fireEvent.click(screen.getByRole("button", { name: "購買申請フォームへ内容をコピー" }));
    expect(await screen.findByText("⚠️ 明細を1件以上選択してください")).toBeInTheDocument();
    expect(props.onPrefill).not.toHaveBeenCalled();
  });

  it("発注明細の単価が無い行は ¥0 と出す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/purchase-orders?"))
          return json({ data: [order], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } });
        if (String(url) === "/api/purchase-orders/PO-1")
          return json({ items: [{ ...detail.items[0], unitPrice: undefined }] });
        return json({}, 404);
      }),
    );
    renderWithSwr(<PurchaseOrderPickerModal onClose={vi.fn()} onPrefill={vi.fn()} />);
    fireEvent.click(await screen.findByText("夏の備品"));
    expect(await screen.findByText("部品A")).toBeInTheDocument();
    expect(screen.getByText("¥0")).toBeInTheDocument();
  });

  it("発注を選び直すと、発注の一覧へ戻る", async () => {
    await openItems();
    fireEvent.click(screen.getByRole("button", { name: "← 発注を選び直す" }));
    expect(await screen.findByPlaceholderText("番号または件名で検索")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "購買申請フォームへ内容をコピー" })).not.toBeInTheDocument();
  });
});
