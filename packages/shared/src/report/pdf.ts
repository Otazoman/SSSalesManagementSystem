import * as v from "valibot";

// 帳票 PDF をブラウザで作る API の応答(PERF-07 B-3・B-4、platform/report-templates/browser-pdf-routes.ts)。
// - GET  /:id/pdf-source の応答 = ReportPdfSource(report-renderer/src/render-report-pdf.ts)
// - POST /:id/pdf の応答 = 各帳票の storePdf の戻り値({success, message} と、指示書は attachmentId)
// report-renderer の型(PDFInvoiceData・InstructionPdfData・CompiledLayout)と同じ形を、JSON で送れる範囲で書いている。
// 型の定義は report-renderer 側が正。ここは応答の検査(ENABLE_RESPONSE_VALIDATION の開発・テスト時)とドキュメント用。
// 応答の本文を検査するだけで、PDF の描画・保存の処理は変えない。

const nullishString = v.nullish(v.string());

// report-renderer/src/types.ts の CompiledLayout(Excel テンプレートを変換したレイアウト)
const compiledCellBorderSchema = v.object({
  top: v.boolean(),
  bottom: v.boolean(),
  left: v.boolean(),
  right: v.boolean(),
});

const compiledCellSchema = v.object({
  row: v.number(),
  col: v.number(),
  rowSpan: v.number(),
  colSpan: v.number(),
  xPt: v.number(),
  yPt: v.number(),
  widthPt: v.number(),
  heightPt: v.number(),
  text: v.string(),
  placeholders: v.array(v.string()),
  fontSizePt: v.number(),
  bold: v.boolean(),
  align: v.picklist(["left", "center", "right"]),
  verticalAlign: v.picklist(["top", "middle", "bottom"]),
  border: compiledCellBorderSchema,
  fillColor: v.nullable(v.string()),
  fontColor: v.string(),
});

const compiledImageSchema = v.object({
  xPt: v.number(),
  yPt: v.number(),
  widthPt: v.number(),
  heightPt: v.number(),
  extension: v.picklist(["png", "jpeg", "jpg"]),
  base64: v.string(),
});

export const reportCompiledLayoutSchema = v.object({
  version: v.literal(1),
  pageMarginsPt: v.object({
    top: v.number(),
    bottom: v.number(),
    left: v.number(),
    right: v.number(),
  }),
  itemTemplateRow: v.nullable(v.number()),
  cells: v.array(compiledCellSchema),
  images: v.array(compiledImageSchema),
});

// report-renderer/src/pdf-generator.ts の PDFInvoiceData(見積・注文請書・請求・納品書・検収書・仕入計上などの様式 document)
export const reportInvoiceDataSchema = v.object({
  templateType: v.picklist([
    "QUOTATION",
    "CUSTOMER_ORDER_FORM",
    "INVOICE",
    "ORDER",
    "ORDER_ACKNOWLEDGMENT",
    "DELIVERY",
    "ACCEPTANCE",
    "PURCHASE_RECOGNITION",
    "SALES_RECOGNITION",
  ]),
  title: v.optional(v.string()),
  code: v.string(),
  date: v.string(),
  customCompanyName: v.string(),
  customCompanyZip: v.optional(v.string()),
  customCompanyAddress: v.string(),
  customCompanyTel: v.string(),
  customCompanyFax: v.string(),
  customerName: v.string(),
  totalAmount: v.number(),
  taxAmount: v.number(),
  memo: nullishString,
  discountTotal: v.optional(v.number()),
  taxBreakdown: v.optional(
    v.object({
      rate10: v.object({ excl: v.number(), tax: v.number() }),
      rate8: v.object({ excl: v.number(), tax: v.number() }),
      rate0: v.object({ excl: v.number(), tax: v.number() }),
    }),
  ),
  quoteTitle: nullishString,
  deliveryDate: nullishString,
  deliveryPlace: nullishString,
  deliveryPlaceAddress: nullishString,
  paymentTerms: nullishString,
  expiryDate: nullishString,
  sourceQuoteNumber: nullishString,
  salesPersonName: nullishString,
  companyInvoiceNo: nullishString,
  sourceWarehouseName: v.optional(v.string()),
  salesOrderNumber: v.optional(v.string()),
  purchaseOrderNumber: v.optional(v.string()),
  items: v.array(
    v.object({
      itemName: v.string(),
      quantity: v.number(),
      unitPrice: v.nullish(v.number()),
      deliveryDate: nullishString,
    }),
  ),
});

// report-renderer/src/generate-instruction-pdf.ts の InstructionPdfData(出荷指示書・入荷指示書の様式 instruction)
export const reportInstructionDataSchema = v.object({
  documentTitle: v.string(),
  code: v.string(),
  date: v.string(),
  recipientLabel: v.string(),
  recipientName: v.string(),
  recipientAddress: nullishString,
  recipientTel: nullishString,
  partnerLabel: v.string(),
  partnerName: v.string(),
  scheduledDateLabel: v.string(),
  scheduledDate: v.string(),
  companyName: v.string(),
  companyZip: nullishString,
  companyAddress: v.string(),
  companyTel: v.string(),
  companyFax: v.string(),
  memo: nullishString,
  staffName: nullishString,
  items: v.array(
    v.object({
      itemId: v.string(),
      itemName: v.string(),
      lotNumber: v.string(),
      quantity: v.number(),
      unit: nullishString,
      remark: nullishString,
      unitPrice: v.nullish(v.number()),
      amount: v.nullish(v.number()),
    }),
  ),
  deliveryAddressee: nullishString,
  deliveryLocation: nullishString,
  deliveryPhone: nullishString,
  salesOrderId: nullishString,
  showPriceColumns: v.optional(v.boolean()),
});

// ReportPdfSource(report-renderer/src/render-report-pdf.ts)。GET /:id/pdf-source の応答
export const reportPdfSourceSchema = v.object({
  documentType: v.string(),
  customLayout: v.nullable(
    v.object({
      layout: reportCompiledLayoutSchema,
      values: v.record(v.string(), v.string()),
      items: v.array(v.record(v.string(), v.string())),
    }),
  ),
  fallback: v.variant("kind", [
    v.object({ kind: v.literal("document"), data: reportInvoiceDataSchema }),
    v.object({ kind: v.literal("instruction"), data: reportInstructionDataSchema }),
  ]),
  appendDocuments: v.optional(v.array(reportInvoiceDataSchema)),
});

// POST /:id/pdf の応答(保存した後の本文)。指示書は attachmentId も返す
export const reportPdfSaveResponseSchema = v.object({
  success: v.literal(true),
  message: v.string(),
  attachmentId: v.optional(v.string()),
});
