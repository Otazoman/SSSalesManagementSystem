// 伝票番号(会社設定で種別ごとにフォーマット可能)の対象一覧を1箇所で管理する。backend(採番)と frontend(会社設定の画面)で同じものを使う。
// 売上・発注・仕入・請求・支払(Item8-11未実装)は、実装時にここへ1行追加するだけで
// 会社設定・自動採番の両方に対応できる設計にしている。
export interface DocumentTypeDefinition {
  key: string;
  label: string;
  defaultPrefix: string;
  // false: 画面(会社設定の伝票番号フォーマット)では設定させない種類(backend の採番だけで使う)
  configurableOnScreen: boolean;
}

export const DOCUMENT_TYPES: DocumentTypeDefinition[] = [
  { key: "quote", label: "見積", defaultPrefix: "QT", configurableOnScreen: true },
  { key: "sales_order", label: "受注", defaultPrefix: "SO", configurableOnScreen: true },
  { key: "purchase_requisition", label: "購買申請", defaultPrefix: "PR", configurableOnScreen: true },
  { key: "purchase_order", label: "発注", defaultPrefix: "PO", configurableOnScreen: true },
  { key: "shipment_instruction", label: "出荷指示書", defaultPrefix: "SI", configurableOnScreen: true },
  { key: "receipt_instruction", label: "入荷指示書", defaultPrefix: "RI", configurableOnScreen: true },
  { key: "shipment", label: "出庫(出荷実績含む)", defaultPrefix: "SH", configurableOnScreen: true },
  { key: "receipt", label: "入庫(入荷実績含む)", defaultPrefix: "RC", configurableOnScreen: true },
  { key: "audit", label: "棚卸", defaultPrefix: "TK", configurableOnScreen: true },
  { key: "disposal", label: "廃棄", defaultPrefix: "DP", configurableOnScreen: true },
  { key: "reclassification", label: "品質区分変更", defaultPrefix: "RQ", configurableOnScreen: true },
  { key: "return", label: "返品", defaultPrefix: "RT", configurableOnScreen: true },
  { key: "approval_request", label: "承認申請", defaultPrefix: "AP", configurableOnScreen: true },
  { key: "sales_invoice", label: "売上", defaultPrefix: "UR", configurableOnScreen: true },
  { key: "purchase_recognition", label: "仕入", defaultPrefix: "SR", configurableOnScreen: true },
  { key: "billing", label: "請求", defaultPrefix: "BL", configurableOnScreen: true },
  { key: "payment", label: "支払", defaultPrefix: "PM", configurableOnScreen: true },
  // 追加要望L-1-a: 単体入金(請求を介さない入金)。"receipt"は入庫で使用済みのため別キー
  { key: "cash_receipt", label: "入金(単体入金)", defaultPrefix: "RV", configurableOnScreen: true },
  // REQ-030 手順3b: 単体支払(支払を介さない支払)
  { key: "cash_disbursement", label: "支払(単体支払)", defaultPrefix: "PV", configurableOnScreen: false },
  // REQ-030 手順4: 返金(得意先へ・仕入先から)
  { key: "refund", label: "返金", defaultPrefix: "RF", configurableOnScreen: false },
  // 追加要望M-1: 商談管理
  { key: "deal", label: "商談", defaultPrefix: "DL", configurableOnScreen: true },
  // REQ-011(2): 一時保管の台帳
  { key: "temporary_holding", label: "一時保管", defaultPrefix: "TH", configurableOnScreen: false },
  // REQ-006: 倉庫間移動
  { key: "stock_transfer", label: "倉庫間移動", defaultPrefix: "TF", configurableOnScreen: false },
];
