import { describe, it, expect } from "vitest";
import { appendOrInjectDownloadLink } from "./append-download-link";

const SITE = { site_url: "https://example.com" };

describe("Item4-c: appendOrInjectDownloadLink", () => {
  it("テンプレートに{download_link}が無い場合は本文末尾にリンクを追記する", () => {
    const body = "いつもお世話になっております。見積書を送付いたします。";
    const result = appendOrInjectDownloadLink(body, SITE, {
      path: "/quote-download",
      query: [["quoteId", "QT-0001"], ["attachmentId", "ATT-0001"]],
      documentLabel: "見積書",
    });

    expect(result).toContain(body);
    expect(result).toContain(
      "https://example.com/quote-download?quoteId=QT-0001&attachmentId=ATT-0001",
    );
  });

  it("テンプレートに{download_link}がある場合はその位置に置換する(追記しない)", () => {
    const body = "ダウンロードはこちら: {download_link}\nよろしくお願いします。";
    const result = appendOrInjectDownloadLink(body, SITE, {
      path: "/quote-download",
      query: [["quoteId", "QT-0002"], ["attachmentId", "ATT-0002"]],
      documentLabel: "見積書",
    });

    expect(result).toBe(
      "ダウンロードはこちら: https://example.com/quote-download?quoteId=QT-0002&attachmentId=ATT-0002\nよろしくお願いします。",
    );
    expect(result).not.toContain("{download_link}");
  });

  it("追記時の本文の形(区切り線・案内文・確認コードの注意)は書類ごとの名前だけが変わる", () => {
    const result = appendOrInjectDownloadLink("本文", SITE, {
      path: "/billing-download",
      query: [["billingId", "BL-1"]],
      documentLabel: "請求書",
    });

    expect(result).toBe(
      [
        "本文",
        "",
        "--------------------------------------------------",
        "請求書のダウンロードはこちらのリンクからお願いいたします。",
        "https://example.com/billing-download?billingId=BL-1",
        "(リンクを開いた後、ご登録のメールアドレス宛に送信される確認コードの入力が必要です)",
        "--------------------------------------------------",
      ].join("\n"),
    );
  });

  it("BUG-126: site_url未設定時は localhost のリンクを作らず、サイトURLの設定を促す400にする", () => {
    expect(() =>
      appendOrInjectDownloadLink("本文", {}, {
        path: "/quote-download",
        query: [["quoteId", "QT-0003"], ["attachmentId", "ATT-0003"]],
        documentLabel: "見積書",
      }),
    ).toThrow("サイトURL)」が未設定のため、ダウンロードのリンクを送れません");
  });

  it("site_urlの末尾スラッシュは除去される", () => {
    const result = appendOrInjectDownloadLink(
      "{download_link}",
      { site_url: "https://example.com/" },
      {
        path: "/quote-download",
        query: [["quoteId", "QT-0004"], ["attachmentId", "ATT-0004"]],
        documentLabel: "見積書",
      },
    );
    expect(result).toBe(
      "https://example.com/quote-download?quoteId=QT-0004&attachmentId=ATT-0004",
    );
  });

  it("query の値は encodeURIComponent で囲む(キーはそのまま、並べた順に繋ぐ)", () => {
    const result = appendOrInjectDownloadLink("{download_link}", SITE, {
      path: "/x-download",
      query: [["b", "a b&c"], ["a", "/?"]],
      documentLabel: "書類",
    });
    expect(result).toBe(
      "https://example.com/x-download?b=a%20b%26c&a=%2F%3F",
    );
  });
});
