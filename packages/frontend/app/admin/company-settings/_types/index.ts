import type { TaxRoundingMode } from "../../../_shared/tax-amounts";
import { DOCUMENT_TYPES as ALL_DOCUMENT_TYPES } from "shared/id/document-types";

export interface SystemSettings {
  company_name: string;
  site_url: string;
  company_zip?: string;
  company_address: string;
  company_tel: string;
  company_fax?: string;
  company_invoice_registration_no?: string;
  is_audit_log_enabled: boolean;
  audit_log_retention_days?: number | null; // 監査ログの保存期間(日)。null は無期限(削除しない)。毎日の Cron で期間を過ぎた行を削除
  mail_log_retention_days?: number | null; // メールログ(送信の記録)の保存期間(日)。null は無期限。送信済み・失敗のものだけ削除
  otp_log_retention_days?: number | null; // OTP の記録の保存期間(日)。null は無期限。作成から期間を過ぎ、有効期限も過ぎた行を削除
  is_partner_approval_enabled: boolean; // ★取引先マスタ承認フラグ(実際に機能する。旧is_master_approval_enabledから改名)
  // Item4-e: マスタ単位の承認フラグ(取引先=is_partner_approval_enabledは既存のまま、他9マスタ分を追加)。
  // 現時点で実際に機能するのは取引先のみ(他9項目は画面のみ整備、詳細実装は後日)。
  is_partner_contact_approval_enabled: boolean;
  is_product_approval_enabled: boolean;
  is_product_price_approval_enabled: boolean;
  is_item_structure_approval_enabled: boolean;
  is_unit_approval_enabled: boolean;
  is_account_approval_enabled: boolean;
  is_warehouse_approval_enabled: boolean;
  is_location_approval_enabled: boolean;
  // 新規要望: 営業拠点マスタ(2026-09-23新設)
  is_business_location_approval_enabled: boolean;
  is_tax_category_approval_enabled: boolean;
  // BUG-097・BUG-098
  is_project_approval_enabled: boolean;
  is_item_reorder_setting_approval_enabled: boolean;
  // Item4-e: 伝票単位の承認フラグ(旧is_document_approval_enabledという単一グローバルフラグを置き換え)。
  // 現時点で実際に機能を持つのはis_quote_approval_enabledのみ(他7つは将来のItem7-10実装時に使用)。
  is_quote_approval_enabled: boolean;
  is_sales_order_approval_enabled: boolean;
  is_purchase_requisition_approval_enabled: boolean;
  is_purchase_order_approval_enabled: boolean;
  // REQ-017: 請求の承認(ON の時は、承認済みの請求だけ PDF の発行・メール送信ができる)
  is_billing_approval_enabled: boolean;
  // REQ-018: 入金(請求への入金・単体入金)と支払の消込の承認
  is_cash_receipt_approval_enabled: boolean;
  is_payment_disbursement_approval_enabled: boolean;
  // REQ-026: 支払の作成の承認
  is_payment_approval_enabled: boolean;
  is_sales_approval_enabled: boolean;
  is_purchase_approval_enabled: boolean;
  is_sales_invoice_requires_shipment: boolean;
  is_purchase_recognition_requires_receipt: boolean;
  is_receiving_approval_enabled: boolean;
  is_shipping_approval_enabled: boolean;
  is_inventory_approval_enabled: boolean;
  // Item6: 在庫マスタ(外部倉庫の指示発行/実績反映、廃棄決定)。今回は画面のみ整備、判定ロジックは後日実装。
  is_shipping_instruction_approval_enabled: boolean;
  is_shipping_result_approval_enabled: boolean;
  is_receiving_instruction_approval_enabled: boolean;
  is_receiving_result_approval_enabled: boolean;
  is_disposal_approval_enabled: boolean;
  is_damage_approval_enabled: boolean;
  is_return_approval_enabled: boolean;
  is_pagination_enabled: boolean; // ★一覧画面のページネーション有効化フラグ
  tax_rounding_mode?: TaxRoundingMode; // BUG-042: 消費税の端数処理
  smtp_host: string;
  smtp_port: string;
  smtp_user: string;
  smtp_pass: string;
  smtp_from: string;
  slack_bot_token: string;
  // BUG-011: 取得APIは秘密の値(smtp_pass・slack_bot_token)を空で返し、設定済みかどうかだけを返す
  smtp_pass_configured?: boolean;
  slack_bot_token_configured?: boolean;
  mail_batch_size: string;
  is_otp_download_restricted_to_contacts: boolean; // ★見積書OTPダウンロードの宛先制限フラグ
  otp_digit_count: string; // OTPコードの桁数
  otp_expiry_minutes: string; // OTPコードの有効期限(分)
  otp_max_attempts: string; // OTPコードの最大試行回数
  login_max_failed_attempts: string; // BUG-022: ログインの失敗回数の上限(続けて失敗したらロック。0は制限なし)
  // REQ-004: ログイン時の OTP(帳票ダウンロード用の otp_* とは別)
  login_otp_digit_count: string; // 桁数(4〜8)
  login_otp_expiry_minutes: string; // 有効期限(分。1〜60)
  login_otp_max_attempts: string; // 入力の試行回数の上限(1〜10)
  login_otp_resend_interval_seconds: string; // 再送の間隔(秒。0〜3600)
  login_otp_required?: boolean; // REQ-031: 全員にログイン時の OTP を必須にする
  // BUG-046: パスワードのルール(本人が設定する時に確かめる。管理者がユーザー管理で設定する時は確かめない)
  password_min_length?: string;
  password_require_uppercase?: boolean;
  password_require_lowercase?: boolean;
  password_require_digit?: boolean;
  password_require_symbol?: boolean;
  // 伝票番号フォーマット(伝票種別キー→設定)。未設定の種別はバックエンド側のデフォルトが使われる
  document_number_formats: Record<string, DocumentNumberFormat>;
  // マスタコードフォーマット(マスタ種別キー→設定)。document_number_formatsと同じ構造・同じ理由
  master_code_formats: Record<string, DocumentNumberFormat>;
  // ファームバンキング: 全銀「総合振込」フォーマットのヘッダーレコードに使う自社(委託者)情報。
  // 半角(数字・半角カナ)での入力が前提(ファイル生成時にそのままJIS X0201へエンコードするため)
  fb_committer_code: string;
  fb_committer_name: string;
  fb_bank_code: string;
  fb_bank_name: string;
  fb_branch_code: string;
  fb_branch_name: string;
  fb_account_type: "ORDINARY" | "CURRENT";
  fb_account_number: string;
}

export interface DocumentNumberFormat {
  usePrefix: boolean;
  prefix: string;
  digitCount: number;
}

export type { DocumentTypeDefinition } from "shared/id/document-types";

// 伝票番号の種類の一覧は packages/shared/src/id/document-types.ts に1つだけ置く(backend の採番と共有)。
// 画面の会社設定に出すのは configurableOnScreen が true のもの(19種類。単体支払・返金・一時保管・倉庫間移動は出さない)
export const DOCUMENT_TYPES = ALL_DOCUMENT_TYPES.filter((d) => d.configurableOnScreen);

export interface UserProfile {
  id: string;
  name: string;
  roleId: string;
  deptName: string;
  companyName: string;
  permissions: string[];
}
