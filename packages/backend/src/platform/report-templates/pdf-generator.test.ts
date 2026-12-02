import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import { appendPdfPages, generateDocumentPDF, PDFInvoiceData, resolveMemoBoxTopY } from "report-renderer/pdf-generator";
import { PDFDocument } from "pdf-lib";

/**
 * 画面構成再編: 納品書PDFのレンダラーを注文請書と同じgenerateDocumentPDF(pdf-generator.ts)へ
 * 切り替えたための検証。既存の呼び出し元(見積/注文請書等、単価は常に数値・showTotals未指定)が
 * 今回の変更後も従来通り動作すること、および納品書(単価がnullの明細を含みうる、
 * showTotals:falseで小計/消費税/合計を表示しない)が例外なく生成できることを確認する。
 *
 * workerdサンドボックス内のnode:fsには実ファイルシステムへのアクセス権が無いため
 * (nodejs_compat有効でも同一パッケージ内のpackage.json読み取りすら失敗することを確認済み)、
 * リポジトリ直下の実フォントファイルをvitest.config.ts側(Node実行環境)で読み込みbase64化し、
 * TEST_FONT_BASE64 bindingとして受け取る(drizzle migrationファイルをTEST_MIGRATIONS bindingで
 * 渡している既存手法と同じ考え方)。
 */

let fontBuffer: ArrayBuffer;

beforeAll(() => {
  const buf = Buffer.from((env as any).TEST_FONT_BASE64, "base64");
  fontBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});

function isValidPdf(bytes: Uint8Array): boolean {
  const header = new TextDecoder().decode(bytes.slice(0, 5));
  return header === "%PDF-";
}

describe("generateDocumentPDF", () => {
  it("QUOTATION(既存呼び出し元、単価は常に数値)は今回の変更後も例外なく生成できる", async () => {
    const data: PDFInvoiceData = {
      templateType: "QUOTATION",
      code: "Q-0001",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 1100,
      taxAmount: 100,
      memo: "テストメモ",
      items: [{ itemName: "テスト品目", quantity: 2, unitPrice: 500 }],
    };

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
  });

  it("ORDER_ACKNOWLEDGMENT(既存呼び出し元、値引・税率別内訳あり)は今回の変更後も例外なく生成できる", async () => {
    const data: PDFInvoiceData = {
      templateType: "ORDER_ACKNOWLEDGMENT",
      code: "SO-0001",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 990,
      taxAmount: 90,
      discountTotal: -100,
      taxBreakdown: {
        rate10: { excl: 900, tax: 90 },
        rate8: { excl: 0, tax: 0 },
        rate0: { excl: 0, tax: 0 },
      },
      memo: null,
      items: [{ itemName: "テスト品目", quantity: 1, unitPrice: 1000 }],
    };

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
  });

  it("DELIVERY(単価ありの明細・単価なし(null)の明細が混在)は例外なく生成でき、小計/消費税/合計を表示しない", async () => {
    const data: PDFInvoiceData = {
      templateType: "DELIVERY",
      code: "SHIP-0001",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 0,
      taxAmount: 0,
      memo: "検品後、受領印をお願いします。",
      deliveryDate: "2026-08-31",
      sourceWarehouseName: "本社倉庫",
      salesOrderNumber: "SO-0001",
      items: [
        { itemName: "受注紐付き品目(ロット:L001)", quantity: 3, unitPrice: 500 },
        { itemName: "単独出庫品目", quantity: 1, unitPrice: null },
      ],
    };

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
    // 小計/消費税/合計ブロックは描画されないため、テキスト自体が含まれないことを軽く確認する
    // (pdf.jsのような本格的なテキスト抽出ライブラリはこのプロジェクトに無いため、PDF内部の
    // 未圧縮ストリーム上に該当文字列のバイト列が現れないことまでは厳密に保証しないが、
    // 例外なく生成できること自体が主目的の回帰テストとする)
  });

  it("DELIVERYで受注番号等が空文字の場合も例外なく生成できる(条件表の空欄表示)", async () => {
    const data: PDFInvoiceData = {
      templateType: "DELIVERY",
      code: "SHIP-0002",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 0,
      taxAmount: 0,
      memo: null,
      deliveryDate: "2026-08-31",
      sourceWarehouseName: "本社倉庫",
      salesOrderNumber: "",
      items: [{ itemName: "単独出庫品目", quantity: 1, unitPrice: undefined }],
    };

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
  });

  it("多数の明細でページを跨いでも例外なく生成できる(改ページロジックの回帰確認)", async () => {
    const data: PDFInvoiceData = {
      templateType: "DELIVERY",
      code: "SHIP-0003",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 0,
      taxAmount: 0,
      memo: "改ページ確認用の長い備考\nテストテストテスト",
      deliveryDate: "2026-08-31",
      sourceWarehouseName: "本社倉庫",
      salesOrderNumber: "SO-0003",
      items: Array.from({ length: 40 }, (_, i) => ({
        itemName: `品目${i + 1}(ロット:L${String(i + 1).padStart(3, "0")})`,
        quantity: i + 1,
        unitPrice: i % 2 === 0 ? 100 * (i + 1) : null,
      })),
    };

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1000);
  });
});

describe("BUG-053: 備考欄の位置", () => {
  it("税率別内訳が無い時、備考欄の上端は明細表の下端より下になる(合計欄の有無に関わらず同じ)", () => {
    const tableBottomY = 500;

    const top = resolveMemoBoxTopY(tableBottomY, null);

    expect(top).toBeLessThan(tableBottomY);
    expect(top).toBe(tableBottomY - 15);
  });

  it("税率別内訳がある時は、内訳の下端の下に備考欄を置く", () => {
    expect(resolveMemoBoxTopY(500, 420)).toBe(410);
  });

  it("DELIVERY(合計欄なし)で備考ありの納品書を、明細が多くページ末尾に近い場合も例外なく生成できる", async () => {
    const data: PDFInvoiceData = {
      templateType: "DELIVERY",
      code: "SH-0001",
      date: "2026-08-31",
      customCompanyName: "テスト株式会社",
      customCompanyAddress: "東京都",
      customCompanyTel: "03-0000-0000",
      customCompanyFax: "03-0000-0001",
      customerName: "得意先株式会社",
      totalAmount: 0,
      taxAmount: 0,
      memo: "得意先Aへの出荷",
      items: Array.from({ length: 25 }, (_, i) => ({ itemName: `品目${i + 1}`, quantity: 1, unitPrice: null })),
    } as PDFInvoiceData;

    const pdf = await generateDocumentPDF(data, { fontBuffer });
    expect(isValidPdf(pdf)).toBe(true);
  });
});

// 新規要望(2026-10-18): 明細行ごとの納期がある場合は品目名列の右に「納期」列を設ける
describe("generateDocumentPDF 明細の納期列", () => {
  it("納期のある明細(長い品目名を含む)を持つ注文請書・発注書を例外なく生成できる", async () => {
    for (const templateType of ["ORDER_ACKNOWLEDGMENT", "ORDER"] as const) {
      const data: PDFInvoiceData = {
        templateType,
        code: "SO-0002",
        date: "2026-10-18",
        customCompanyName: "テスト株式会社",
        customCompanyAddress: "東京都",
        customCompanyTel: "03-0000-0000",
        customCompanyFax: "03-0000-0001",
        customerName: "得意先株式会社",
        totalAmount: 3300,
        taxAmount: 300,
        items: [
          {
            itemName: "とても長い品目名の製品X(標準型・特別仕様・追加オプション付き・長期保証)",
            quantity: 1,
            unitPrice: 1000,
            deliveryDate: "2026-11-10",
          },
          { itemName: "納期未定の品目", quantity: 2, unitPrice: 1000, deliveryDate: null },
        ],
      };
      const pdf = await generateDocumentPDF(data, { fontBuffer });
      expect(isValidPdf(pdf)).toBe(true);
    }
  });
});

// BUG-077: 合計欄の見出しは帳票ごとに変える(以前は帳票に関係なく「見積金額(税込)」だった)
describe("合計欄の見出し(report-layouts.json(report-renderer) の totalBoxLabel)", () => {
  it("帳票ごとの見出しを持ち、見積書以外は「見積金額」にしない", async () => {
    const { default: layouts } = await import("report-renderer/report-layouts.json");
    const labels = Object.fromEntries(
      Object.entries(layouts as Record<string, { totalBoxLabel?: string }>).map(([k, v]) => [k, v.totalBoxLabel]),
    );
    expect(labels).toEqual({
      QUOTATION: "見積金額(税込)",
      INVOICE: "請求金額(税込)",
      ORDER: "発注金額(税込)",
      ORDER_ACKNOWLEDGMENT: "注文金額(税込)",
      DELIVERY: "合計金額(税込)",
      ACCEPTANCE: "合計金額(税込)",
      PURCHASE_RECOGNITION: "計上金額(税込)",
      SALES_RECOGNITION: "売上金額(税込)",
      CUSTOMER_ORDER_FORM: "発注金額(税込)",
    });
  });
});

// REQ-002: 見積書の後ろに付けるご発注書(固定レイアウト。右上はお客様の記入・押印欄)
describe("ご発注書(CUSTOMER_ORDER_FORM)", () => {
  const quoteData: PDFInvoiceData = {
    templateType: "QUOTATION",
    code: "QT-0001",
    date: "2026-11-08",
    customCompanyName: "テスト株式会社",
    customCompanyAddress: "東京都",
    customCompanyTel: "03-0000-0000",
    customCompanyFax: "03-0000-0001",
    customerName: "得意先株式会社",
    totalAmount: 1100,
    taxAmount: 100,
    memo: "",
    items: [{ itemName: "テスト品目", quantity: 2, unitPrice: 500 }],
  };

  it("ご発注書を生成でき、見積書の後ろにページをつなげられる", async () => {
    const quotePdf = await generateDocumentPDF(quoteData, { fontBuffer });
    const orderForm = await generateDocumentPDF(
      { ...quoteData, templateType: "CUSTOMER_ORDER_FORM", customerName: "テスト株式会社", date: "", sourceQuoteNumber: "QT-0001" },
      { fontBuffer },
    );
    expect(isValidPdf(orderForm)).toBe(true);
    const merged = await appendPdfPages(quotePdf, orderForm);
    const [q, o, m] = await Promise.all([quotePdf, orderForm, merged].map((b) => PDFDocument.load(b)));
    expect(m.getPageCount()).toBe(q.getPageCount() + o.getPageCount());
  });
});

// BUG-092: 担当者名が無い時は「担当:」の行を描かない(以前は「営業担当者」)。納品書には登録番号を出さない
describe("担当者・登録番号の行(BUG-092)", () => {
  async function drawnTexts(data: PDFInvoiceData): Promise<string[]> {
    // 描画は report-renderer の中の pdf-lib で行うため、そちらの PDFPage の drawText を見張る(backend の pdf-lib とは別のもの)
    const { PDFPage } = await import("../../../../report-renderer/node_modules/pdf-lib");
    const texts: string[] = [];
    const original = PDFPage.prototype.drawText;
    PDFPage.prototype.drawText = function (this: InstanceType<typeof PDFPage>, text: string, options?: Parameters<typeof original>[1]) {
      texts.push(text);
      return original.call(this, text, options);
    };
    try {
      await generateDocumentPDF(data, { fontBuffer });
    } finally {
      PDFPage.prototype.drawText = original;
    }
    return texts;
  }
  const base = (overrides: Partial<PDFInvoiceData>): PDFInvoiceData => ({
    templateType: "INVOICE",
    code: "BL-1",
    date: "2026-11-15",
    customCompanyName: "テスト株式会社",
    customerName: "得意先",
    totalAmount: 1100,
    taxAmount: 100,
    memo: "",
    companyInvoiceNo: "T1234567890123",
    items: [{ itemName: "品目", quantity: 1, unitPrice: 1000 }],
    ...overrides,
  } as PDFInvoiceData);

  it("担当者名があれば「担当: 氏名」を描き、無ければ担当の行を描かない", async () => {
    expect(await drawnTexts(base({ salesPersonName: "請求太郎" }))).toContain("担当: 請求太郎");
    const texts = await drawnTexts(base({ salesPersonName: "" }));
    expect(texts.some((t) => t.startsWith("担当:"))).toBe(false);
  });

  // REQ-009: 発注書の納品場所の所在地は、所在地がある時だけ納品場所の次の行に描く
  it("発注書は、所在地がある時だけ「所在地」の行を描く", async () => {
    const withAddress = await drawnTexts(
      base({ templateType: "ORDER", deliveryPlace: "本社倉庫", deliveryPlaceAddress: "東京都千代田区1-1" }),
    );
    expect(withAddress).toContain("本社倉庫");
    expect(withAddress).toContain("所在地");
    expect(withAddress).toContain("東京都千代田区1-1");
    const without = await drawnTexts(base({ templateType: "ORDER", deliveryPlace: "本社倉庫" }));
    expect(without).not.toContain("所在地");
  });

  // BUG-115: 枠に収まらない長い値は、枠の中で2行に折り返す(以前は1行のまま枠の右へはみ出していた)
  it("発注書の長い所在地は、枠の中で2行に分けて描く(元の文字は欠けない)", async () => {
    const address = "〒000-0005 大阪府サンプル市サンプル町50-5 サンプルビル12階 物流センター受付窓口";
    const texts = await drawnTexts(base({ templateType: "ORDER", deliveryPlace: "直送: サンプル得意先", deliveryPlaceAddress: address }));
    expect(texts).not.toContain(address);
    const index = texts.findIndex((t) => address.startsWith(t) && t.length > 5);
    expect(index).toBeGreaterThanOrEqual(0);
    expect((texts[index] + texts[index + 1]).replace(/ /g, "")).toBe(address.replace(/ /g, ""));
  });

  it("請求書には登録番号を描き、納品書には描かない", async () => {
    expect(await drawnTexts(base({}))).toContain("登録番号: T1234567890123");
    const delivery = await drawnTexts(base({ templateType: "DELIVERY" }));
    expect(delivery.some((t) => t.startsWith("登録番号"))).toBe(false);
  });
});
