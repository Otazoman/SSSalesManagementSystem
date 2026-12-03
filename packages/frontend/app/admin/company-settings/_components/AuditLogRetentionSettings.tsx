"use client";

import { SystemSettings } from "../_types";

interface AuditLogRetentionSettingsProps {
  settings: SystemSettings;
  setSettings: React.Dispatch<React.SetStateAction<SystemSettings>>;
  canWrite: boolean;
}

export function AuditLogRetentionSettings({
  settings,
  setSettings,
  canWrite,
}: AuditLogRetentionSettingsProps) {
  return (
    <div className="p-6 space-y-4 bg-slate-50/20">
      <div>
        <label
          htmlFor="audit-log-retention-days"
          className="block text-xs font-semibold text-slate-800 mb-1"
        >
          監査ログの保存期間(日)
        </label>
        <input
          id="audit-log-retention-days"
          type="number"
          inputMode="numeric"
          min={1}
          max={3650}
          step={1}
          disabled={!canWrite}
          placeholder="無期限"
          className="w-32 border border-slate-300 p-2 text-base sm:text-xs bg-white text-slate-900 placeholder-slate-500 rounded focus:border-indigo-500 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
          value={settings.audit_log_retention_days ?? ""}
          onChange={(e) =>
            setSettings({
              ...settings,
              audit_log_retention_days:
                e.target.value === "" ? null : Number(e.target.value),
            })
          }
        />
        <p className="text-[11px] text-slate-600 mt-1">
          空欄の場合は削除しません。毎日、期間を過ぎた監査ログを削除します。
        </p>
      </div>
    </div>
  );
}
