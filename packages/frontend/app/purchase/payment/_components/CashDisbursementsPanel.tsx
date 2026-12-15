"use client";

import { useCashDisbursements } from "../_hooks/useCashDisbursements";
import { METHOD_LABELS, CashDisbursementFilters } from "../_types/cash-disbursements";
import { StatusBadge } from "../../../_shared/ui/StatusBadge";
import { LoadingGate } from "../../../_shared/ui/LoadingGate";
import { MessageBanner } from "../../../_shared/ui/MessageBanner";
import { Modal } from "../../../_shared/ui/Modal";
import { FormActions } from "../../../_shared/ui/FormActions";
import { buttonClass } from "../../../_shared/ui/Button";
import { PartnerSearchSelect, type PartnerSearchStatus } from "../../../_shared/ui/PartnerSearchSelect";
import { usePartnerNames } from "../../../_shared/hooks/use-master-names";

/** 単体支払は、どの種別の取引先でも・取引停止の取引先でも選べる(一覧の絞り込みと登録の両方) */
const ALL_PARTNER_TYPES = "all";
const ALL_PARTNER_STATUSES: PartnerSearchStatus[] = ["active", "temporary", "suspended"];
import { ReconciliationApprovalBadge } from "../../../_shared/ui/ReconciliationApprovalBadge";
import { RefundRegisterModal } from "../../../_shared/ui/RefundRegisterModal";

const INPUT_CLASS =
  "border border-slate-400 rounded px-2 py-1.5 bg-white text-slate-900 placeholder-slate-500 text-base sm:text-xs";
const SUB_BUTTON = buttonClass({ variant: "secondary" });
const MAIN_BUTTON = buttonClass({ variant: "primary" });

interface CashDisbursementsPanelProps {
  // 支払管理画面(purchase_payment)の権限をそのまま使う(単体支払は支払管理の中の機能)
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

// REQ-030 手順3b: 支払管理の「支払(単体支払)」タブ。支払を介さない支払の登録・支払への紐づけ・紐づけの解除・削除・CSV出力(単体入金のタブと同じ形)
export function CashDisbursementsPanel({
  canCreate,
  canUpdate,
  canDelete,
}: CashDisbursementsPanelProps) {
  const c = useCashDisbursements(true);

  // 表示中の支払・選んでいる取引先の名前だけ、by-ids で読む(PERF-13)
  const partnerName = usePartnerNames([
    ...c.rows.map((r) => r.partnerId),
    c.linkTarget?.partnerId,
    c.draft.partnerId,
    c.registerForm.partnerId,
  ]);
  const canSubmitRegister =
    !!c.registerForm.partnerId &&
    !!c.registerForm.disbursementDate &&
    Number(c.registerForm.amount) >= 1;

  return (
    <div className="w-full space-y-4">
      <div className="border-b pb-3 border-slate-200">
        <h2 className="text-lg font-black text-slate-900">💸 支払(単体支払)</h2>
        <p className="text-xs text-slate-700 mt-1">
          何の支払か決まっていない支払を、取引先・支払日・金額を指定して登録します。登録すると「仮払金 / 現金預金」の仕訳を自動で作ります
          (支払消込の承認が有効な時は、承認された時に作ります)。支払が決まったら、同じ取引先の支払に「紐づけ」て消込します。紐づけると「買掛金 / 仮払金」の仕訳を自動で作ります。
          仕訳を作った支払は削除できず、紐づけの仕訳を作った後は紐づけを解除できません(仕訳を作れなかった時は、仕訳ルールを確かめて「伝票を選んで仕訳を作る」画面から作れます)。
        </p>
      </div>

      <MessageBanner message={c.message} error={c.error} />

      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="space-y-1">
          <span className="block font-semibold text-slate-800">取引先</span>
          {/* 空欄は「すべて」(絞り込まない)。候補は検索で絞る(PERF-13) */}
          <PartnerSearchSelect
            ariaLabel="取引先で絞り込み"
            placeholder="すべて(コード・名前で検索)"
            types={ALL_PARTNER_TYPES}
            statuses={ALL_PARTNER_STATUSES}
            value={c.draft.partnerId}
            onChange={(row) => c.changeDraft("partnerId", row?.id ?? "")}
            className="w-56"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-semibold text-slate-800">状態</span>
          <select
            value={c.draft.status}
            onChange={(e) =>
              c.changeDraft(
                "status",
                e.target.value as CashDisbursementFilters["status"],
              )
            }
            className={INPUT_CLASS}
          >
            <option value="all">すべて</option>
            <option value="UNLINKED">未紐づけ</option>
            <option value="LINKED">紐づけ済み</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="block font-semibold text-slate-800">
            支払日(開始)
          </span>
          <input
            type="date"
            value={c.draft.startDate}
            onChange={(e) => c.changeDraft("startDate", e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        <label className="space-y-1">
          <span className="block font-semibold text-slate-800">
            支払日(終了)
          </span>
          <input
            type="date"
            value={c.draft.endDate}
            onChange={(e) => c.changeDraft("endDate", e.target.value)}
            className={INPUT_CLASS}
          />
        </label>
        {/* BUG-031: 条件は入力するとすぐ反映されるため、「検索」ボタンは置かない */}
        <button onClick={c.handleClear} className={SUB_BUTTON}>
          条件をクリア
        </button>
        <button
          onClick={() => void c.handleDownloadCsv()}
          disabled={c.downloading}
          className={SUB_BUTTON}
        >
          CSVダウンロード
        </button>
        {canCreate && (
          <button onClick={c.openRegister} className={MAIN_BUTTON}>
            ➕ 支払を登録
          </button>
        )}
      </div>

      {c.loading ? (
        <LoadingGate label="読み込み中..." />
      ) : (
        <div className="overflow-auto max-h-[70vh] border border-slate-200 rounded-lg bg-white">
          <table className="min-w-full text-xs text-slate-900">
            <thead className="bg-slate-100 text-slate-900">
              <tr>
                {[
                  "支払番号",
                  "取引先",
                  "支払日",
                  "金額",
                  "方法",
                  "状態",
                  "紐づけ先の支払",
                  "摘要",
                  "操作",
                ].map((h) => (
                  <th
                    key={h}
                    className="px-3 py-2 text-left whitespace-nowrap sticky top-0 bg-slate-100"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.rows.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-3 py-8 text-center text-slate-700"
                  >
                    該当する支払がありません
                  </td>
                </tr>
              )}
              {c.rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono font-bold whitespace-nowrap">
                    {r.id}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {partnerName(r.partnerId)}
                  </td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {r.disbursementDate.slice(0, 10)}
                  </td>
                  <td className="px-3 py-2 font-mono font-bold text-right whitespace-nowrap">
                    ¥{r.amount.toLocaleString()}
                    {/* REQ-030 手順4b: 返金してもらった額 */}
                    {(r.refundedAmount ?? 0) > 0 && (
                      <span className="block text-[11px] font-bold text-slate-700">
                        返金 ¥{(r.refundedAmount ?? 0).toLocaleString()}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {METHOD_LABELS[r.method]}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      {r.status === "LINKED" ? (
                        <StatusBadge label="紐づけ済み" tone="emerald" />
                      ) : (
                        <StatusBadge label="未紐づけ" tone="amber" />
                      )}
                      {/* 承認待ち・差戻しの単体支払は紐づけできない */}
                      <ReconciliationApprovalBadge status={r.approvalStatus} />
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {r.paymentHeaderId ?? ""}
                  </td>
                  <td className="px-3 py-2">{r.memo ?? ""}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.status === "UNLINKED" && (r.approvalStatus ?? "APPROVED") === "APPROVED" && canUpdate && (
                      <button
                        onClick={() => void c.openLink(r)}
                        className="px-2 py-0.5 mr-1 border border-indigo-600 text-indigo-800 rounded bg-white hover:bg-indigo-50 font-semibold"
                      >
                        支払へ紐づけ
                      </button>
                    )}
                    {/* REQ-030 手順4b: 返してもらっていない残りがある未紐づけの単体支払は、返金を登録できる(登録の権限) */}
                    {r.status === "UNLINKED" &&
                      (r.approvalStatus ?? "APPROVED") === "APPROVED" &&
                      canCreate &&
                      r.amount - (r.refundedAmount ?? 0) > 0 && (
                        <button
                          onClick={() => c.setRefundTarget(r)}
                          className="px-2 py-0.5 mr-1 border border-slate-600 text-slate-900 rounded bg-white hover:bg-slate-50 font-semibold"
                        >
                          返金
                        </button>
                      )}
                    {/* REQ-030 手順2: 紐づけの解除は支払の削除の権限(サーバーと同じ) */}
                    {r.status === "LINKED" && canDelete && (
                      <button
                        onClick={() => void c.unlink(r)}
                        className="px-2 py-0.5 mr-1 border border-amber-700 text-amber-900 rounded bg-white hover:bg-amber-50 font-semibold"
                      >
                        紐づけを解除
                      </button>
                    )}
                    {r.status === "UNLINKED" && r.approvalStatus !== "PENDING" && canDelete && (
                      <button
                        onClick={() => void c.remove(r)}
                        className="px-2 py-0.5 border border-red-600 text-red-800 rounded bg-white hover:bg-red-50 font-semibold"
                      >
                        削除
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {c.showRegister && (
        <Modal
          title="支払を登録"
          onClose={() => c.setShowRegister(false)}
          warnOnDiscard
          footer={
            <FormActions
              mode="create"
              onCancel={() => c.setShowRegister(false)}
              onSubmit={() => void c.submitRegister()}
              loading={c.saving}
              submitDisabled={!canSubmitRegister}
            />
          }
        >
          <label className="block space-y-1">
            <span className="font-semibold text-slate-800">取引先 *</span>
            <PartnerSearchSelect
              ariaLabel="取引先"
              types={ALL_PARTNER_TYPES}
              value={c.registerForm.partnerId}
              onChange={(row) =>
                c.setRegisterForm({
                  ...c.registerForm,
                  partnerId: row?.id ?? "",
                })
              }
              className="w-full"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-800">支払日 *</span>
              <input
                type="date"
                value={c.registerForm.disbursementDate}
                onChange={(e) =>
                  c.setRegisterForm({
                    ...c.registerForm,
                    disbursementDate: e.target.value,
                  })
                }
                className={`${INPUT_CLASS} w-full`}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-800">金額(円) *</span>
              <input
                type="number"
                min={1}
                value={c.registerForm.amount}
                onChange={(e) =>
                  c.setRegisterForm({
                    ...c.registerForm,
                    amount: e.target.value,
                  })
                }
                className={`${INPUT_CLASS} w-full`}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-800">支払方法</span>
            <select
              value={c.registerForm.method}
              onChange={(e) =>
                c.setRegisterForm({
                  ...c.registerForm,
                  method: e.target.value as typeof c.registerForm.method,
                })
              }
              className={`${INPUT_CLASS} w-full`}
            >
              {Object.entries(METHOD_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-800">摘要</span>
            <input
              type="text"
              value={c.registerForm.memo}
              onChange={(e) =>
                c.setRegisterForm({ ...c.registerForm, memo: e.target.value })
              }
              className={`${INPUT_CLASS} w-full`}
            />
          </label>
        </Modal>
      )}

      {c.refundTarget && (
        <RefundRegisterModal
          sourceType="CASH_DISBURSEMENT"
          sourceId={c.refundTarget.id}
          maxAmount={c.refundTarget.amount - (c.refundTarget.refundedAmount ?? 0)}
          onClose={() => c.setRefundTarget(null)}
          onSubmit={c.submitRefund}
        />
      )}
      {c.linkTarget && (
        <Modal
          title={
            <>
              支払[{c.linkTarget.id}](¥{c.linkTarget.amount.toLocaleString()}
              )を支払へ紐づけて消込
            </>
          }
          size="2xl"
          onClose={() => c.setLinkTarget(null)}
          footer={
            <FormActions mode="view" onCancel={() => c.setLinkTarget(null)} />
          }
        >
          <p className="text-slate-700">
            {partnerName(c.linkTarget.partnerId)}{" "}
            の、まだ全額消込されていない支払から選択してください。
          </p>
          <div className="overflow-auto max-h-72 border border-slate-200 rounded">
            <table className="min-w-full">
              <thead className="bg-slate-100">
                <tr>
                  {["支払番号", "支払日", "支払額", "消込済み", "状況", ""].map(
                    (h) => (
                      <th
                        key={h}
                        className="px-3 py-1.5 text-left whitespace-nowrap"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {c.paymentCandidates.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-3 py-6 text-center text-slate-700"
                    >
                      紐づけできる支払がありません
                    </td>
                  </tr>
                )}
                {c.paymentCandidates.map((b) => (
                  <tr key={b.id}>
                    <td className="px-3 py-1.5 font-mono font-bold">{b.id}</td>
                    <td className="px-3 py-1.5 font-mono">
                      {String(b.paymentDate).slice(0, 10)}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-right">
                      ¥{b.totalAmount.toLocaleString()}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-right">
                      ¥{b.reconciledAmount.toLocaleString()}
                    </td>
                    <td className="px-3 py-1.5">
                      {b.reconciliationStatus === "PARTIALLY_RECONCILED"
                        ? "一部消込"
                        : "未消込"}
                    </td>
                    <td className="px-3 py-1.5">
                      <button
                        onClick={() => void c.submitLink(b.id)}
                        disabled={c.saving}
                        className="px-2 py-0.5 border border-indigo-600 text-indigo-800 rounded bg-white hover:bg-indigo-50 font-semibold disabled:opacity-50"
                      >
                        この支払に紐づける
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}
