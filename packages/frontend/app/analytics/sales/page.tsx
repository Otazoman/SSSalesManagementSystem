"use client";

import { PageHeader } from "../../_shared/ui/PageHeader";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";

export default function AnalyticsSalesPage() {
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
      <PageHeader title="📊 売上・粗利の分析" description="期間・条件を指定して、売上・返品・値引・粗利を集計します。" />
    </div>
  );
}
