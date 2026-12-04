import * as v from "valibot";

// 会社設定の項目定義の正本(PUT の入力チェックと、その型。backend の company-settings.schema.ts が再公開する)。
// 項目を追加・変更する時は companySettingsFields を直す。下の応答の定義(GET)も同じ項目名で書くこと
// (ずれは末尾の型チェックで typecheck が落ちる)。
// frontend の SystemSettings(_types/index.ts)は任意項目や型の絞り込みが違うため、この定義へは寄せていない。

// 画面から文字列またはBooleanで送られてくる入力をBooleanに変換するカスタム変換器
const booleanTransform = v.pipe(
  v.union([v.boolean(), v.string()]),
  v.transform((val) => {
    if (typeof val === "boolean") return val;
    return val === "true";
  }),
);

// ログの保存期間(日)の入力チェック。空欄・null は null(無期限)、1〜3650 の整数以外は 400
function logRetentionDaysField(label: string) {
  return v.pipe(
    v.nullish(v.union([v.string(), v.number()]), null),
    v.transform((val) => {
      if (val === null || val === undefined) return null;
      const text = String(val).trim();
      return text === "" ? null : Number(text);
    }),
    v.check(
      (val) => val === null || (Number.isInteger(val) && val >= 1 && val <= 3650),
      `${label}の保存期間は、1〜3650(日)の整数で入力してください`,
    ),
  );
}

// 項目の定義(PUT の入力。画面から来た値を変換して保存する形)
export const companySettingsFields = {
  company_name: v.optional(v.string(), ""),
  site_url: v.optional(v.string(), ""),
  company_zip: v.optional(v.string(), ""),
  company_address: v.optional(v.string(), ""),
  company_tel: v.optional(v.string(), ""),
  company_fax: v.optional(v.string(), ""),
  // Item4-a: 帳票テンプレートの{{company_invoice_no}}に対応(インボイス制度の登録番号)
  company_invoice_registration_no: v.optional(v.string(), ""),
  is_audit_log_enabled: v.optional(booleanTransform, true),
  // ログの保存期間(日)。空欄・null は「無期限(削除しない)」。1〜3650 の整数の時だけ、毎日の Cron で期間を過ぎた行を削除する
  audit_log_retention_days: logRetentionDaysField("監査ログ"),
  mail_log_retention_days: logRetentionDaysField("メールログ"),
  otp_log_retention_days: logRetentionDaysField("OTP の記録"),
  // 旧is_master_approval_enabled。実態は取引先マスタ専用のフラグのため実情に合わせて改名(本番未稼働のため移行処理なしで改名)。
  is_partner_approval_enabled: v.optional(booleanTransform, false),
  // Item4-e: マスタ単位の承認トグル(取引先=is_partner_approval_enabledは既存のまま維持、
  // 他9マスタ分を新規追加)。現時点で実際に機能を持つのは取引先(is_partner_approval_enabled)のみ。
  // 他9項目は将来のItem5実装時に使う想定で、値の保存先だけ先に用意しておく(画面のみ整備、詳細実装は後日)。
  is_partner_contact_approval_enabled: v.optional(booleanTransform, false),
  is_product_approval_enabled: v.optional(booleanTransform, false),
  is_product_price_approval_enabled: v.optional(booleanTransform, false),
  is_item_structure_approval_enabled: v.optional(booleanTransform, false),
  is_unit_approval_enabled: v.optional(booleanTransform, false),
  is_account_approval_enabled: v.optional(booleanTransform, false),
  is_warehouse_approval_enabled: v.optional(booleanTransform, false),
  is_location_approval_enabled: v.optional(booleanTransform, false),
  // 新規要望: 営業拠点マスタ(2026-09-23新設)
  is_business_location_approval_enabled: v.optional(booleanTransform, false),
  is_tax_category_approval_enabled: v.optional(booleanTransform, false),
  // BUG-097・BUG-098
  is_project_approval_enabled: v.optional(booleanTransform, false),
  is_item_reorder_setting_approval_enabled: v.optional(booleanTransform, false),
  // REQ-017
  is_billing_approval_enabled: v.optional(booleanTransform, false),
  is_cash_receipt_approval_enabled: v.optional(booleanTransform, false),
  is_payment_disbursement_approval_enabled: v.optional(booleanTransform, false),
  // REQ-026: 支払の作成の承認
  is_payment_approval_enabled: v.optional(booleanTransform, false),
  // Item4-e: 伝票単位の承認トグル(旧is_document_approval_enabledという単一グローバルフラグを廃止し、
  // 伝票種別ごとに置き換え)。現時点で実際に機能を持つのはis_quote_approval_enabledのみ。
  // 他7項目は将来のItem7-10実装時に使う想定で、値の保存先だけ先に用意しておく。
  is_quote_approval_enabled: v.optional(booleanTransform, false),
  is_sales_order_approval_enabled: v.optional(booleanTransform, false),
  // Item9 Phase3: 購買申請。ON時は購買申請の承認申請提出(REGISTER)・変更申請(UPDATE)・
  // 削除申請(DELETE)がWorkflowEngine経由の承認必須になる(quotes/sales_ordersと同じ標準パターン)。
  is_purchase_requisition_approval_enabled: v.optional(booleanTransform, false),
  is_purchase_order_approval_enabled: v.optional(booleanTransform, false),
  is_sales_approval_enabled: v.optional(booleanTransform, false),
  is_purchase_approval_enabled: v.optional(booleanTransform, false),
  // Item8/10(2026-09-13ユーザー確認済み): 売上/仕入の残計上可能数量の基準を選択式にする。
  // false(既定)=受注/発注明細数量に対して独立計上可能。true=出荷/入荷済み数量までしか計上不可
  is_sales_invoice_requires_shipment: v.optional(booleanTransform, false),
  is_purchase_recognition_requires_receipt: v.optional(booleanTransform, false),
  is_receiving_approval_enabled: v.optional(booleanTransform, false),
  is_shipping_approval_enabled: v.optional(booleanTransform, false),
  is_inventory_approval_enabled: v.optional(booleanTransform, false),
  // Item6: 在庫マスタ(外部倉庫の指示発行/実績反映、廃棄決定)。今回は値の保存先のみ用意し、
  // workflow-engine/settings.ts側の判定関数は次回以降のセッションで実装する(後日配線パターン)。
  is_shipping_instruction_approval_enabled: v.optional(booleanTransform, false),
  is_shipping_result_approval_enabled: v.optional(booleanTransform, false),
  is_receiving_instruction_approval_enabled: v.optional(booleanTransform, false),
  is_receiving_result_approval_enabled: v.optional(booleanTransform, false),
  is_disposal_approval_enabled: v.optional(booleanTransform, false),
  // Item6 Phase6-3-2: 品質区分変更(破損・不良品管理)。良品⇔破損品/検品待ちどちらの向きの
  // 変更も承認対象とする。targetTypeは入出庫と同じinventory_stockを共有するため、
  // 承認フロー設定自体は新規に追加不要(このON/OFFフラグのみ独立させる)。
  is_damage_approval_enabled: v.optional(booleanTransform, false),
  // Item6 Phase6-3-3: 返品(仕入先へ返品/得意先から返品の両方向)。在庫を増減させる操作のため
  // 独立のフラグとする。targetTypeは入出庫と同じinventory_stockを共有するため、
  // 承認フロー設定自体は新規に追加不要(このON/OFFフラグのみ独立させる)。
  is_return_approval_enabled: v.optional(booleanTransform, false),
  is_pagination_enabled: v.optional(booleanTransform, false),
  // BUG-042: 消費税の端数処理(伝票ごと・税率ごとに1回)。floor=切り捨て / round=四捨五入 / ceil=切り上げ
  tax_rounding_mode: v.optional(v.picklist(["floor", "round", "ceil"]), "floor"),
  // 分析: 年度の開始月(1〜12)。今年度・前年度の期間の初期値に使う(既定は4月)
  fiscal_year_start_month: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "4"),
    v.transform((val) => String(val).trim()),
    v.check((val) => /^\d{1,2}$/.test(val) && Number(val) >= 1 && Number(val) <= 12, "年度の開始月は、1〜12の数字で入力してください"),
  ),
  smtp_host: v.optional(v.string(), "smtp.gmail.com"),
  smtp_port: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "587"),
    v.transform((val) => String(val).trim()),
  ),
  smtp_user: v.optional(v.string(), ""),
  smtp_pass: v.optional(v.string(), ""),
  smtp_from: v.optional(v.string(), ""),
  // Item0: 通知outbox関連
  slack_bot_token: v.optional(v.string(), ""),
  mail_batch_size: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "5"),
    v.transform((val) => String(val).trim()),
  ),
  // Item4-c: 見積書OTPダウンロードで、入力メールアドレスを取引先の登録済み連絡先に限定するか
  is_otp_download_restricted_to_contacts: v.optional(booleanTransform, true),
  // Item4-c: OTPの桁数・有効期限(分)・最大試行回数(いずれも可変設定、ユーザー確認済み)
  otp_digit_count: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "4"),
    v.transform((val) => String(val).trim()),
  ),
  otp_expiry_minutes: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "10"),
    v.transform((val) => String(val).trim()),
  ),
  otp_max_attempts: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "5"),
    v.transform((val) => String(val).trim()),
  ),
  // BUG-022: ログインの失敗回数の上限。続けてこの回数失敗したアカウントはロック(無効化)する。0は制限なし
  login_max_failed_attempts: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "5"),
    v.transform((val) => String(val).trim()),
    v.regex(/^\d{1,3}$/, "ログインの失敗回数の上限は、0〜999の数字で入力してください"),
  ),
  // REQ-004: ログイン時の OTP(帳票ダウンロード用の otp_* とは別の設定)。桁数・有効期限(分)・入力の試行回数の上限・再送の間隔(秒)
  login_otp_digit_count: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "6"),
    v.transform((val) => String(val).trim()),
    v.check((val) => /^\d$/.test(val) && Number(val) >= 4 && Number(val) <= 8, "ログインOTPの桁数は、4〜8の数字で入力してください"),
  ),
  login_otp_expiry_minutes: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "10"),
    v.transform((val) => String(val).trim()),
    v.check((val) => /^\d{1,2}$/.test(val) && Number(val) >= 1 && Number(val) <= 60, "ログインOTPの有効期限は、1〜60(分)の数字で入力してください"),
  ),
  login_otp_max_attempts: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "5"),
    v.transform((val) => String(val).trim()),
    v.check((val) => /^\d{1,2}$/.test(val) && Number(val) >= 1 && Number(val) <= 10, "ログインOTPの試行回数の上限は、1〜10の数字で入力してください"),
  ),
  login_otp_resend_interval_seconds: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "60"),
    v.transform((val) => String(val).trim()),
    v.check((val) => /^\d{1,4}$/.test(val) && Number(val) <= 3600, "ログインOTPの再送の間隔は、0〜3600(秒)の数字で入力してください"),
  ),
  // REQ-031: 全員にログイン時の OTP を必須にする(ON の時は、本人の設定に関わらず全員に確認コードを求める)
  login_otp_required: v.optional(booleanTransform, false),
  // BUG-046: パスワードのルール。本人が設定する時(変更・再設定)に確かめ、管理者がユーザー管理で設定する時は確かめない
  password_min_length: v.pipe(
    v.optional(v.union([v.string(), v.number()]), "8"),
    v.transform((val) => String(val).trim()),
    v.check(
      (val) => /^\d{1,2}$/.test(val) && Number(val) >= 8 && Number(val) <= 64,
      "パスワードの最小文字数は、8〜64の数字で入力してください",
    ),
  ),
  password_require_uppercase: v.optional(booleanTransform, false),
  password_require_lowercase: v.optional(booleanTransform, false),
  password_require_digit: v.optional(booleanTransform, false),
  password_require_symbol: v.optional(booleanTransform, false),
  // 伝票番号フォーマット(伝票種別キー→設定)。未実装の伝票種別が今後増えても、
  // ここはスキーマ変更なしでキーを追加していけるようv.recordにしている
  document_number_formats: v.optional(
    v.record(
      v.string(),
      v.object({
        usePrefix: v.optional(booleanTransform, true),
        prefix: v.optional(v.string(), ""),
        digitCount: v.pipe(
          v.optional(v.union([v.string(), v.number()]), "4"),
          v.transform((val) => Number(val)),
          v.minValue(1),
          v.maxValue(10),
        ),
      }),
    ),
    {},
  ),
  // マスタコードフォーマット(マスタ種別キー→設定)。document_number_formatsと同じ理由でv.recordにしている
  master_code_formats: v.optional(
    v.record(
      v.string(),
      v.object({
        usePrefix: v.optional(booleanTransform, true),
        prefix: v.optional(v.string(), ""),
        digitCount: v.pipe(
          v.optional(v.union([v.string(), v.number()]), "4"),
          v.transform((val) => Number(val)),
          v.minValue(1),
          v.maxValue(10),
        ),
      }),
    ),
    {},
  ),
  // ファームバンキング: 全銀協会「総合振込」フォーマットのヘッダーレコードに必要な自社(委託者)情報。
  // 半角カナでの入力を前提とする(ファイル生成時にJIS X0201へそのままエンコードするため、
  // 全角/かな漢字が混じっているとエンコードできず生成エラーになる)
  fb_committer_code: v.optional(v.string(), ""),
  fb_committer_name: v.optional(v.string(), ""),
  fb_bank_code: v.optional(v.string(), ""),
  fb_bank_name: v.optional(v.string(), ""),
  fb_branch_code: v.optional(v.string(), ""),
  fb_branch_name: v.optional(v.string(), ""),
  fb_account_type: v.optional(v.string(), "ORDINARY"),
  fb_account_number: v.optional(v.string(), ""),
};

// PUT: システム設定更新用スキーマ
export const UpdateCompanySettingsSchema = v.object(companySettingsFields);

export type UpdateCompanySettingsInput = v.InferOutput<
  typeof UpdateCompanySettingsSchema
>;


// 会社設定(GET /api/admin/company-settings)の応答の定義。
// 保存値は PUT の入力を変換した後の形(backend の UpdateCompanySettingsInput)で、GET はそれに
// SMTPパスワード・Slack Botトークンを空文字にした値と、設定済みかどうかの判定を加えて返す。
const flag = v.boolean();
const text = v.string();
const logRetentionDays = v.nullable(v.number());
// 数値の設定は、画面からの入力を文字列に揃えて保存している
const numericText = v.string();

const documentNumberFormat = v.object({
  usePrefix: v.boolean(),
  prefix: v.string(),
  digitCount: v.number(),
});

export const companySettingsClientResponseSchema = v.object({
  company_name: text,
  site_url: text,
  company_zip: text,
  company_address: text,
  company_tel: text,
  company_fax: text,
  company_invoice_registration_no: text,
  is_audit_log_enabled: flag,
  audit_log_retention_days: logRetentionDays,
  mail_log_retention_days: logRetentionDays,
  otp_log_retention_days: logRetentionDays,
  is_partner_approval_enabled: flag,
  is_partner_contact_approval_enabled: flag,
  is_product_approval_enabled: flag,
  is_product_price_approval_enabled: flag,
  is_item_structure_approval_enabled: flag,
  is_unit_approval_enabled: flag,
  is_account_approval_enabled: flag,
  is_warehouse_approval_enabled: flag,
  is_location_approval_enabled: flag,
  is_business_location_approval_enabled: flag,
  is_tax_category_approval_enabled: flag,
  is_project_approval_enabled: flag,
  is_item_reorder_setting_approval_enabled: flag,
  is_billing_approval_enabled: flag,
  is_cash_receipt_approval_enabled: flag,
  is_payment_disbursement_approval_enabled: flag,
  is_payment_approval_enabled: flag,
  is_quote_approval_enabled: flag,
  is_sales_order_approval_enabled: flag,
  is_purchase_requisition_approval_enabled: flag,
  is_purchase_order_approval_enabled: flag,
  is_sales_approval_enabled: flag,
  is_purchase_approval_enabled: flag,
  is_sales_invoice_requires_shipment: flag,
  is_purchase_recognition_requires_receipt: flag,
  is_receiving_approval_enabled: flag,
  is_shipping_approval_enabled: flag,
  is_inventory_approval_enabled: flag,
  is_shipping_instruction_approval_enabled: flag,
  is_shipping_result_approval_enabled: flag,
  is_receiving_instruction_approval_enabled: flag,
  is_receiving_result_approval_enabled: flag,
  is_disposal_approval_enabled: flag,
  is_damage_approval_enabled: flag,
  is_return_approval_enabled: flag,
  is_pagination_enabled: flag,
  tax_rounding_mode: v.picklist(["floor", "round", "ceil"]),
  fiscal_year_start_month: numericText,
  smtp_host: text,
  smtp_port: numericText,
  smtp_user: text,
  smtp_pass: text,
  smtp_from: text,
  slack_bot_token: text,
  mail_batch_size: numericText,
  is_otp_download_restricted_to_contacts: flag,
  otp_digit_count: numericText,
  otp_expiry_minutes: numericText,
  otp_max_attempts: numericText,
  login_max_failed_attempts: numericText,
  login_otp_digit_count: numericText,
  login_otp_expiry_minutes: numericText,
  login_otp_max_attempts: numericText,
  login_otp_resend_interval_seconds: numericText,
  login_otp_required: flag,
  password_min_length: numericText,
  password_require_uppercase: flag,
  password_require_lowercase: flag,
  password_require_digit: flag,
  password_require_symbol: flag,
  document_number_formats: v.record(v.string(), documentNumberFormat),
  master_code_formats: v.record(v.string(), documentNumberFormat),
  fb_committer_code: text,
  fb_committer_name: text,
  fb_bank_code: text,
  fb_bank_name: text,
  fb_branch_code: text,
  fb_branch_name: text,
  fb_account_type: text,
  fb_account_number: text,
  smtp_pass_configured: flag,
  slack_bot_token_configured: flag,
});

export type CompanySettingsClientResponse = v.InferOutput<typeof companySettingsClientResponseSchema>;

// 応答の項目名が入力の項目名と一致することを型で確かめる(一致しない時は typecheck が落ちる)。
// 応答は保存値の形(出力の型)のまま、検査の上限・既定値は入力側にだけ持つ
type CompanySettingsResponseOnlyKeys = "smtp_pass_configured" | "slack_bot_token_configured";
type CompanySettingsKeyDrift =
  | Exclude<keyof UpdateCompanySettingsInput, keyof CompanySettingsClientResponse>
  | Exclude<keyof CompanySettingsClientResponse, keyof UpdateCompanySettingsInput | CompanySettingsResponseOnlyKeys>;
export const companySettingsKeysMatch: [CompanySettingsKeyDrift] extends [never] ? true : CompanySettingsKeyDrift = true;
