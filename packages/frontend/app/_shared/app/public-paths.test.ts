import { describe, it, expect } from "vitest";
import { isPublicPagePath } from "./public-paths";

describe("isPublicPagePath", () => {
  it.each([
    "/login",
    "/setup-init-admin",
    "/forgot-password",
    "/force-password-change",
    "/password-reset",
    "/quote-download",
    "/shipment-instruction-download",
    "/receipt-instruction-download",
    "/order-download",
    "/delivery-note-download",
    "/purchase-order-download",
    "/acceptance-inspection-download",
    "/sales-invoice-download",
    "/billing-download",
  ])("%s は未ログインでも開ける", (path) => {
    expect(isPublicPagePath(path)).toBe(true);
  });

  it.each([
    "/",
    "/dashboard",
    "/admin",
    "/login/",
    "/login/extra",
    "/quote-download/extra",
    "/api/auth/login",
    "/favicon.ico",
    "",
  ])("%s は公開ページではない(完全一致のみ)", (path) => {
    expect(isPublicPagePath(path)).toBe(false);
  });
});
