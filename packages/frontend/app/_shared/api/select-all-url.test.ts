import { describe, it, expect } from "vitest";
import { selectAllUrlOfList } from "./select-all-url";

describe("selectAllUrlOfList", () => {
  it("検索条件だけを付け、page・limit・並び順は外す", () => {
    const url = selectAllUrlOfList(
      "/api/sales-orders/select-all",
      "/api/sales-orders?id=SO&status=APPROVED&page=3&limit=50&sortBy=id&sortOrder=asc",
    );
    expect(url).toBe("/api/sales-orders/select-all?id=SO&status=APPROVED");
  });

  it("条件が無ければ素のパスだけを返す", () => {
    expect(selectAllUrlOfList("/api/quotes/select-all", "/api/quotes?page=1&limit=50")).toBe(
      "/api/quotes/select-all",
    );
  });
});
