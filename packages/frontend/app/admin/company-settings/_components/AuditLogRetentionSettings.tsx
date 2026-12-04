"use client";

import { SystemSettings } from "../_types";

type RetentionKey = "audit_log_retention_days" | "mail_log_retention_days" | "otp_log_retention_days";

interface AuditLogRetentionSettingsProps {
  settings: SystemSettings;
  setSettings: React.Dispatch<React.SetStateAction<SystemSettings>>;
  canWrite: boolean;
}

interface RetentionFieldProps {
  id: string;
  label: string;
  help: string;
  fieldKey: RetentionKey;
  settings: SystemSettings;
  setSettings: React.Dispatch<React.SetStateAction<SystemSettings>>;
  canWrite: boolean;
}

// 保存期間(日)の1項目。空欄は null(無期限)として保存する
function RetentionField({ id, label, help, fieldKey, settings, setSettings, canWrite }: RetentionFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-slate-800 mb-1">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={3650}
        step={1}
        disabled={!canWrite}
        placeholder="無期限"
        className="w-32 border border-slate-300 p-2 text-base sm:text-xs bg-white text-slate-900 placeholder-slate-500 rounded focus:border-indigo-500 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
        value={settings[fieldKey] ?? ""}
        onChange={(e) =>
          setSettings({
            ...settings,
            [fieldKey]: e.target.value === "" ? null : Number(e.target.value),
          })
        }
      />
      <p className="text-[11px] text-slate-600 mt-1">{help}</p>
    </div>
  );
}

export function AuditLogRetentionSettings({
  settings,
  setSettings,
  canWrite,
}: AuditLogRetentionSettingsProps) {
  const common = { settings, setSettings, canWrite };
  return (
    <div className="p-6 space-y-4 bg-slate-50/20">
      <h3 className="text-sm font-semibold text-slate-800">ログの保存期間</h3>
      <RetentionField
        {...common}
        id="audit-log-retention-days"
        label="監査ログの保存期間(日)"
        help="空欄の場合は削除しません。毎日、期間を過ぎた監査ログを削除します。"
        fieldKey="audit_log_retention_days"
      />
      <RetentionField
        {...common}
        id="mail-log-retention-days"
        label="メールログの保存期間(日)"
        help="空欄の場合は削除しません。毎日、期間を過ぎたメール送信の記録(送信済み・送信失敗のもの)を削除します。送信待ちの記録は削除しません。取引の書類を送った記録は、保存が必要な場合があります(税理士にご確認ください)。"
        fieldKey="mail_log_retention_days"
      />
      <RetentionField
        {...common}
        id="otp-log-retention-days"
        label="OTP の記録の保存期間(日)"
        help="空欄の場合は削除しません。毎日、期間を過ぎ、有効期限も過ぎた OTP(確認コード)の記録を削除します。"
        fieldKey="otp_log_retention_days"
      />
    </div>
  );
}
