"use client";

import { useState, useEffect, useRef } from "react";
import { useSWRConfig } from "swr";
import { apiFetch } from "../../../_shared/hooks/use-api-fetch";
import { useCompanySettingsData } from "../../../_shared/data/use-company-settings-data";
import {
  reloadSharedAuthAndSettings,
  useAuthProfileData,
} from "../../../_shared/data/use-auth-profile-data";
import { SystemSettings, UserProfile } from "../_types";

// 会社設定の画面の権限(プロフィールの権限から決める。読めていない時は全て false)
function companyPermissionsOf(userProfile: UserProfile | undefined) {
  if (!userProfile) return { hasMenuAccess: false, canRead: false, canWrite: false };
  if (userProfile.roleId === "admin") {
    return { hasMenuAccess: true, canRead: true, canWrite: true };
  }
  const userPerms = userProfile.permissions || [];
  const hasWriteToken =
    userPerms.includes("company_settings:create") ||
    userPerms.includes("company_settings:update");
  return {
    hasMenuAccess: userPerms.includes("company_settings:menu"),
    canRead: userPerms.includes("company_settings:read"),
    canWrite: hasWriteToken,
  };
}

export function useCompanySettings() {
  const { mutate } = useSWRConfig();
  const [settings, setSettings] = useState<SystemSettings>({
    company_name: "",
    site_url: "",
    company_zip: "",
    company_address: "",
    company_tel: "",
    company_fax: "",
    company_invoice_registration_no: "",
    is_audit_log_enabled: true,
    is_partner_approval_enabled: false,
    is_partner_contact_approval_enabled: false,
    is_product_approval_enabled: false,
    is_product_price_approval_enabled: false,
    is_item_structure_approval_enabled: false,
    is_unit_approval_enabled: false,
    is_account_approval_enabled: false,
    is_warehouse_approval_enabled: false,
    is_location_approval_enabled: false,
    is_business_location_approval_enabled: false,
    is_project_approval_enabled: false,
    is_item_reorder_setting_approval_enabled: false,
    is_tax_category_approval_enabled: false,
    is_quote_approval_enabled: false,
    is_sales_order_approval_enabled: false,
    is_purchase_requisition_approval_enabled: false,
    is_purchase_order_approval_enabled: false,
    is_sales_approval_enabled: false,
    is_purchase_approval_enabled: false,
    is_billing_approval_enabled: false,
    is_cash_receipt_approval_enabled: false,
    is_payment_disbursement_approval_enabled: false,
    is_payment_approval_enabled: false,
    is_sales_invoice_requires_shipment: false,
    is_purchase_recognition_requires_receipt: false,
    is_receiving_approval_enabled: false,
    is_shipping_approval_enabled: false,
    is_inventory_approval_enabled: false,
    is_shipping_instruction_approval_enabled: false,
    is_shipping_result_approval_enabled: false,
    is_receiving_instruction_approval_enabled: false,
    is_receiving_result_approval_enabled: false,
    is_disposal_approval_enabled: false,
    is_damage_approval_enabled: false,
    is_return_approval_enabled: false,
    is_pagination_enabled: false,
    audit_log_retention_days: null,
    mail_log_retention_days: null,
    otp_log_retention_days: null,
    tax_rounding_mode: "floor",
    fiscal_year_start_month: "4",
    is_otp_download_restricted_to_contacts: true,
    otp_digit_count: "4",
    otp_expiry_minutes: "10",
    otp_max_attempts: "5",
    login_max_failed_attempts: "5",
    login_otp_digit_count: "6",
    login_otp_expiry_minutes: "10",
    login_otp_max_attempts: "5",
    login_otp_resend_interval_seconds: "60",
    login_otp_required: false,
    password_min_length: "8",
    password_require_uppercase: false,
    password_require_lowercase: false,
    password_require_digit: false,
    password_require_symbol: false,
    smtp_host: "",
    smtp_port: "587",
    smtp_user: "",
    smtp_pass: "",
    smtp_from: "",
    slack_bot_token: "",
    smtp_pass_configured: false,
    slack_bot_token_configured: false,
    mail_batch_size: "5",
    document_number_formats: {},
    master_code_formats: {},
    fb_committer_code: "",
    fb_committer_name: "",
    fb_bank_code: "",
    fb_bank_name: "",
    fb_branch_code: "",
    fb_branch_name: "",
    fb_account_type: "ORDINARY",
    fb_account_number: "",
  });

  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // 会社設定は画面を開くたびに最新を読み、読めた時点で1回だけ画面の値へ反映する(読み直しで入力中の値を上書きしない)
  const [settingsReady, setSettingsReady] = useState(false);
  const settingsInitRef = useRef(false);
  const { error: settingsError } = useCompanySettingsData({
    fresh: true,
    onLoad: (loaded) => {
      if (settingsInitRef.current) return;
      settingsInitRef.current = true;
      setSettings(loaded);
      setSettingsReady(true);
    },
    onError: (err) => {
      console.error("初期化エラー:", err);
      setError("システム初期化中にエラーが発生しました");
    },
  });

  // 権限ステート(プロフィールを読んだ時点で、同じ描画の中で決まる)
  const { profile: userProfile, error: profileError } = useAuthProfileData();
  const { hasMenuAccess, canRead, canWrite } = companyPermissionsOf(userProfile);
  // プロフィールを読み終わるまで「読み込み中」(失敗した時も読み終わった扱い)
  const profileLoading = userProfile === undefined && profileError === undefined;
  // プロフィールの読み込みに失敗した時(以前の初期化の catch と同じ)
  // 描画の中で一度だけ画面のエラーへ反映する(effect 内の setState を使わない)
  const [reportedProfileError, setReportedProfileError] = useState<unknown>(undefined);
  if (profileError !== undefined && profileError !== reportedProfileError) {
    setReportedProfileError(profileError);
    setError("システム初期化中にエラーが発生しました");
  }
  useEffect(() => {
    if (profileError === undefined) return;
    console.error("初期化エラー:", profileError);
  }, [profileError]);

  // メールテスト用
  const [testEmail, setTestEmail] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testMessage, setTestMessage] = useState("");
  const [testError, setTestError] = useState("");

  const saveSettings = async () => {
    if (!canWrite) {
      setError("あなたにはこの設定を変更する権限(更新権限)がありません");
      return;
    }

    setError("");
    setMessage("");
    setSubmitting(true);

    try {
      await apiFetch("/api/company-settings", {
        method: "PUT",
        json: settings,
        defaultErrorMessage: "更新に失敗しました",
      });
      // 会社設定と、それから決まるプロフィール・画面一覧を取り直すようにする(会社設定は表示中のものを今すぐ読み直す)
      reloadSharedAuthAndSettings(mutate);

      setMessage("Cloudflare KVマスタ設定を上書き更新しました");
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const sendTestEmail = async () => {
    if (!testEmail) return;

    setTestError("");
    setTestMessage("");
    setSendingTest(true);
    try {
      const data = await apiFetch<{ message: string }>("/api/company-settings/test-email", {
        method: "POST",
        json: { toEmail: testEmail, settings },
        defaultErrorMessage: "送信に失敗しました",
      });
      setTestMessage(data.message);
    } catch (err) {
      if (err instanceof Error) setTestError(err.message);
    } finally {
      setSendingTest(false);
    }
  };

  return {
    settings,
    setSettings,
    loading: profileLoading || (!settingsReady && !settingsError),
    submitting,
    message,
    error,
    hasMenuAccess,
    canRead,
    canWrite,
    testEmail,
    setTestEmail,
    sendingTest,
    testMessage,
    testError,
    setTestError,
    setTestMessage,
    saveSettings,
    sendTestEmail,
  };
}
