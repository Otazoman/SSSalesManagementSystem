import { describe, it, expect, vi, afterEach } from "vitest";
import { lookupProductByScanCode } from "./product-scan";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lookupProductByScanCode", () => {
  it("前後の空白を除いたコードで by-scan-code を呼び、見つかった品目を返す", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse({ product: { id: "ITEM-A", name: "品目A", productBarcode: "4900", status: "active", baseUnitCode: "pcs", standardSalesPrice: 0, standardPurchasePrice: 0 } }));
    vi.stubGlobal("fetch", fetchSpy);

    const row = await lookupProductByScanCode("  4900 ");

    expect(String(fetchSpy.mock.calls[0][0])).toBe("/api/products/by-scan-code?code=4900");
    expect(row?.id).toBe("ITEM-A");
  });

  it("見つからない時は null(エラーにしない)", async () => {
    vi.stubGlobal("fetch", vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse({ product: null })));
    expect(await lookupProductByScanCode("NOPE")).toBeNull();
  });

  it("空白だけのコードは問い合わせず null", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse({ product: null }));
    vi.stubGlobal("fetch", fetchSpy);
    expect(await lookupProductByScanCode("   ")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("失敗した時は例外(取得の失敗として呼び出し元で扱う)", async () => {
    vi.stubGlobal("fetch", vi.fn<(input: RequestInfo | URL) => Promise<Response>>(async () => jsonResponse({ success: false, message: "サーバーエラー" }, 500)));
    await expect(lookupProductByScanCode("X")).rejects.toThrow("サーバーエラー");
  });
});
