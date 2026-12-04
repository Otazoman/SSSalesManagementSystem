import { describe, it, expect, vi, afterEach, type Mock } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { SwrTestWrapper } from "../../../_shared/data/swr-test-wrapper";
import { useQuoteFormInitialData } from "./useQuoteFormInitialData";
import type { QuoteRecord, PartnerMaster, ProductMaster, UserOption } from "../_types";
import type { QuoteFormHeader } from "./useQuoteFormHeader";
import type { QuoteFormItems } from "./useQuoteFormItems";
import type { QuoteFormAttachments } from "./useQuoteFormAttachments";
import type { QuoteFormPartner } from "./useQuoteFormPartner";
import type { QuoteFormCompany } from "./useQuoteFormCompany";

// 呼ばれた関数を記録するだけの袋(分割代入できるように、名前ごとに vi.fn を返す)
function spyBag<T>(): T {
  const fns = new Map<string, Mock>();
  return new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key !== "string") return undefined;
        if (!fns.has(key)) fns.set(key, vi.fn());
        return fns.get(key);
      },
    },
  ) as unknown as T;
}

// 再描画の間も同じ配列を渡す(effect の依存が毎回変わって、無関係に再実行されないようにする)
const PARTNERS: PartnerMaster[] = [];
const PRODUCTS: ProductMaster[] = [];
const USERS: UserOption[] = [];

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// 会社設定の応答を、gate が解除されるまで待たせられる(後から読めた場合の確認用)
function stubFetch(gate?: Promise<void>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/company-settings")) {
        if (gate) await gate;
        return jsonResponse({
          company_name: "テスト会社",
          company_zip: "100-0001",
          company_address: "東京都千代田区",
          company_tel: "03-0000-0000",
          company_fax: "03-0000-0001",
        });
      }
      return jsonResponse({});
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function props(editingId: string, initialData: QuoteRecord, company: QuoteFormCompany) {
  return {
    editingId,
    initialData,
    partners: PARTNERS,
    products: PRODUCTS,
    userMaster: USERS,
    currentUserEmployeeNumber: undefined,
    header: spyBag<QuoteFormHeader>(),
    items: spyBag<QuoteFormItems>(),
    attachments: spyBag<QuoteFormAttachments>(),
    company,
    partner: spyBag<QuoteFormPartner>(),
  };
}

function record(id: string, companyName = ""): QuoteRecord {
  return { id, items: [], attachments: [], company_name: companyName } as unknown as QuoteRecord;
}

describe("useQuoteFormInitialData の会社の情報", () => {
  it("同じ画面で会社情報が空の見積を続けて開くと、どちらも会社設定から反映する", async () => {
    stubFetch();
    const company = spyBag<QuoteFormCompany>();
    const setName = company.setCompanyName as unknown as Mock;

    const { rerender } = renderHook((p: ReturnType<typeof props>) => useQuoteFormInitialData(p), {
      initialProps: props("A", record("A"), company),
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(setName).toHaveBeenCalledWith("テスト会社"));

    setName.mockClear();
    rerender(props("B", record("B"), company));
    await waitFor(() => expect(setName).toHaveBeenCalledWith("テスト会社"));
  });

  it("会社情報のある見積は、後から読めた会社設定で上書きしない", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    stubFetch(gate);
    const company = spyBag<QuoteFormCompany>();
    const setName = company.setCompanyName as unknown as Mock;

    renderHook(() => useQuoteFormInitialData(props("A", record("A", "自社A"), company)), {
      wrapper: SwrTestWrapper,
    });
    await waitFor(() => expect(setName).toHaveBeenCalledWith("自社A"));

    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(setName).not.toHaveBeenCalledWith("テスト会社");
    expect(setName).toHaveBeenLastCalledWith("自社A");
  });
});
