import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchDirectShipmentPlace, formatDirectShipmentPlace, splitDirectShipmentPlace } from "./direct-shipment-place";
import { resetMasterRowBatchForTests } from "../../../_shared/hooks/master-row-batch";

// REQ-005: 直送の発注の納品場所(直送先)の組み立て
describe("formatDirectShipmentPlace", () => {
  const partner = { name: "得意先A", postalCode: "100-0001", address: "東京都千代田区1-1" };

  it("受注で納品先を選んでいれば、得意先名と納品先の名前・住所にする", () => {
    expect(
      formatDirectShipmentPlace(partner, { name: "大阪倉庫", postalCode: "530-0001", address: "大阪市北区1-1" }, "自由入力"),
    ).toBe("直送: 得意先A 大阪倉庫 〒530-0001 大阪市北区1-1");
  });

  it("納品先が無ければ受注の納品場所、それも無ければ得意先の住所にする", () => {
    expect(formatDirectShipmentPlace(partner, null, "現場事務所")).toBe("直送: 得意先A 現場事務所");
    expect(formatDirectShipmentPlace(partner, null, null)).toBe("直送: 得意先A 〒100-0001 東京都千代田区1-1");
  });

  it("何も取得できなければ「直送」だけにする", () => {
    expect(formatDirectShipmentPlace(null, null, null)).toBe("直送");
  });
});

// REQ-009: 納品場所を名称と所在地に分ける
describe("splitDirectShipmentPlace", () => {
  const partner = { name: "得意先A", postalCode: "100-0001", address: "東京都千代田区1-1" };
  it("納品先があれば、名称は「直送: 得意先名 納品先名」、所在地は納品先の住所", () => {
    expect(splitDirectShipmentPlace(partner, { name: "大阪倉庫", postalCode: "530-0001", address: "大阪市北区1-1" }, "自由入力")).toEqual({
      name: "直送: 得意先A 大阪倉庫",
      address: "〒530-0001 大阪市北区1-1",
    });
  });
  it("納品先が無ければ所在地は受注の納品場所、それも無ければ得意先の住所", () => {
    expect(splitDirectShipmentPlace(partner, null, "現場事務所")).toEqual({ name: "直送: 得意先A", address: "現場事務所" });
    expect(splitDirectShipmentPlace(partner, null, null)).toEqual({ name: "直送: 得意先A", address: "〒100-0001 東京都千代田区1-1" });
    expect(splitDirectShipmentPlace(null, null, null)).toEqual({ name: "直送", address: "" });
  });
});

// PERF-13: 直送先の取引先は、一覧の部分一致検索ではなく by-ids で同じ ID の1件を読む
function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("fetchDirectShipmentPlace: 取引先は ID で1件だけ読む", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetMasterRowBatchForTests();
  });

  it("受注の取引先を by-ids で読み、一覧の ID 検索(?id=)は使わない", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/sales-orders/SO-1") {
        return jsonResponse({ partnerId: "P-10", deliveryPlace: null, deliveryDestinationId: null });
      }
      if (url.pathname === "/api/partners/by-ids") {
        return jsonResponse([{ id: "P-10", name: "得意先十", postalCode: "100-0001", address: "東京都" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", spy);

    const place = await fetchDirectShipmentPlace("SO-1");

    expect(place).toEqual({ name: "直送: 得意先十", address: "〒100-0001 東京都" });
    const urls = spy.mock.calls.map((c) => String(c[0]));
    expect(urls).toContain("/api/partners/by-ids?ids=P-10");
    expect(urls.some((u) => u.startsWith("/api/partners?id="))).toBe(false);
  });

  it("by-ids に同じ ID が無ければ、部分一致で似た ID の取引先を使わず「直送」だけにする", async () => {
    const spy = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/sales-orders/SO-2") {
        return jsonResponse({ partnerId: "P-1", deliveryPlace: null, deliveryDestinationId: null });
      }
      // 同じ ID の取引先が無い(by-ids は空)。似た ID の取引先は使わない
      if (url.pathname === "/api/partners/by-ids") return jsonResponse([]);
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", spy);

    const place = await fetchDirectShipmentPlace("SO-2");

    expect(place).toEqual({ name: "直送", address: "" });
  });
});
