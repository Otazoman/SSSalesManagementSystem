"use client";

import { useState } from "react";
import { usePagePermissions } from "../../_shared/app/use-page-permission";
import { useConfirm } from "../../_shared/hooks/use-confirm";
import { PageHeader } from "../../_shared/ui/PageHeader";
import { LoadingGate } from "../../_shared/ui/LoadingGate";
import { AccessDeniedInline } from "../../_shared/ui/AccessDeniedInline";
import { MessageBanner } from "../../_shared/ui/MessageBanner";
import { useInventoryCostClosing } from "./_hooks/useInventoryCostClosing";
import { useMonthDetail } from "./_hooks/useMonthDetail";
import { ClosingSummary } from "./_components/ClosingSummary";
import { ClosePanel } from "./_components/ClosePanel";
import { ClosedMonthsTable } from "./_components/ClosedMonthsTable";
import { MonthDetailTable } from "./_components/MonthDetailTable";
import { OpeningCostPanel } from "./_components/OpeningCostPanel";
import { MethodNote } from "./_components/MethodNote";
import { formatMonthLabel } from "./_lib/format";

// 在庫の月次の締め(月別総平均法)。閲覧は read、締め・締め直し・期首の単価の CSV 取込は update
export default function InventoryCostClosingPage() {
  const { canRead, canUpdate, loading: permsLoading } = usePagePermissions();
  const enabled = !permsLoading && canRead;
  const closing = useInventoryCostClosing(enabled);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  // 締め・締め直しの後に、選んでいる月の明細を読み直すための番号
  const [refreshKey, setRefreshKey] = useState(0);
  const detail = useMonthDetail(selectedMonth, enabled, refreshKey);
  const confirm = useConfirm();

  if (permsLoading) return <LoadingGate />;
  if (!canRead) {
    return (
      <AccessDeniedInline
        title="🔒 この画面を閲覧する権限がありません"
        description="管理者にお問い合わせください。"
      />
    );
  }

  const { status } = closing;

  const handleClose = async (month: string) => {
    await closing.closeMonth(month);
    setRefreshKey((k) => k + 1);
  };

  const handleReclose = async (month: string) => {
    const ok = await confirm(
      `${formatMonthLabel(month)} 以降に締めた月を、すべて計算し直します。\n締めた後に変わった仕入や期首の単価を反映します。月の数によっては時間がかかります。よろしいですか？`,
    );
    if (!ok) return;
    await closing.recloseFrom(month);
    setRefreshKey((k) => k + 1);
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="🗓️ 在庫の月次の締め"
        description="月ごとに、在庫の単価(月別総平均法)を計算して保存します。締めた単価は、在庫の分析の「月別総平均法」で使われます。"
      />

      <MessageBanner
        message={closing.message || undefined}
        error={closing.error || undefined}
        warning={
          closing.busy && closing.progress
            ? closing.progress
            : status && status.warningCount > 0
              ? "締めた後に仕入の変更があります。締め直してください"
              : undefined
        }
      />

      <MethodNote />

      {closing.loading && !status ? (
        <p className="text-sm text-slate-700">読み込み中...</p>
      ) : status ? (
        <>
          <ClosingSummary status={status} />
          <ClosePanel status={status} canUpdate={canUpdate} busy={closing.busy} onClose={handleClose} />
          <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">締めた月</h2>
            <ClosedMonthsTable
              closings={status.closings}
              canUpdate={canUpdate}
              busy={closing.busy}
              selectedMonth={selectedMonth}
              onShowDetail={setSelectedMonth}
              onReclose={handleReclose}
            />
          </section>
          {selectedMonth && (
            <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">{formatMonthLabel(selectedMonth)} の明細</h2>
              <MonthDetailTable
                detail={detail.detail}
                loading={detail.loading}
                error={detail.error}
                limit={detail.limit}
                onPageChange={detail.setPage}
                onLimitChange={detail.setLimit}
              />
            </section>
          )}
          <OpeningCostPanel
            openingCosts={closing.openingCosts}
            canUpdate={canUpdate}
            busy={closing.busy}
            onChanged={closing.reload}
            onMessage={closing.setMessage}
            onError={closing.setError}
          />
        </>
      ) : (
        <MessageBanner error={closing.error || "締めの状況を読み込めませんでした"} />
      )}
    </div>
  );
}
