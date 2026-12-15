import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchPanel } from "./SearchPanel";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function setup(overrides: Partial<Parameters<typeof SearchPanel>[0]> = {}) {
  const props = {
    searchItemId: "",
    setSearchItemId: vi.fn(),
    searchPriceType: "",
    setSearchPriceType: vi.fn(),
    searchPartnerId: "",
    setSearchPartnerId: vi.fn(),
    searchStatus: "",
    setSearchStatus: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
  render(
    <SwrTestWrapper>
      <SearchPanel {...props} />
    </SwrTestWrapper>,
  );
  return props;
}

describe("SearchPanel(product-prices)", () => {
  it("品目は全件の一覧を読まず、入力した文字で候補を探して選んだ品目のコードを渡す", async () => {
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () =>
      jsonResponse({ data: [{ id: "ITEM-1", name: "品目A", baseUnitCode: "KG" }], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const props = setup();
    expect(fetchSpy).not.toHaveBeenCalled();

    await userEvent.type(screen.getByRole("combobox", { name: "品目で絞り込み" }), "IT");
    await waitFor(() => expect(screen.getByRole("option", { name: /品目A/ })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("option", { name: /品目A/ }));
    expect(props.setSearchItemId).toHaveBeenCalledWith("ITEM-1");
    // 候補の欄をフォーカスした時点で、入力の無い検索(keyword 空)が先に走るため、入力した文字の検索を探す
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("/api/products?keyword=&");
    expect(urls.some((url) => url.includes("/api/products?keyword=IT"))).toBe(true);
  });

  it("適用取引先の候補は検索で選ぶ(全件を読まない)", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    setup();
    expect(screen.getByRole("combobox", { name: "適用取引先で絞り込み" })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("標準単価設定(空欄)のみのチェックを入れると、取引先の値を standard にする", async () => {
    const props = setup();
    await userEvent.click(screen.getByRole("checkbox", { name: /標準単価設定/ }));
    expect(props.setSearchPartnerId).toHaveBeenCalledWith("standard");
  });

  it("条件をクリアクリックでonClearを呼ぶ", async () => {
    const props = setup();
    await userEvent.click(screen.getByRole("button", { name: "条件をクリア" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });
});
