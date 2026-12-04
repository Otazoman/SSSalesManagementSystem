"use client";

import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";

export default function AnalyticsBalancesPage() {
  const { canRead, loading: permsLoading } = usePagePermissions();

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader title="⚖️ 売掛・買掛の残高" description="基準日時点の得意先ごとの売掛残高と、仕入先ごとの買掛残高を経過日数の区分で確認します。" />
    </div>
  );
}
