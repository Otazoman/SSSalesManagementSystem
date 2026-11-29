import React, { useState } from "react";
import { Button } from "../../../_shared/ui/Button";
import { Modal } from "../../../_shared/ui/Modal";
import { PaymentDetail } from "../_types";
import { DocumentCompletionControl } from "../../../_shared/ui/DocumentCompletionControl";
import { METHOD_LABELS } from "../../../_shared/payment-method-labels";
import { todayJst } from "../../../_shared/jst-date";
import { ReconciliationApprovalBadge, pendingApprovalAmount } from "../../../_shared/ui/ReconciliationApprovalBadge";
import { useConfirm } from "../../../_shared/hooks/use-confirm";
import { RefundRegisterModal } from "../../../_shared/ui/RefundRegisterModal";
import type { RefundPayload } from "../../../_shared/refunds";
import { ADJUSTMENT_REASON_LABELS, type AdjustmentReason } from "../../../_shared/reconciliation-adjustment";

interface PaymentDetailModalProps {
  detail: PaymentDetail | null;
  onClose: () => void;
  onRecordDisbursement: (
    paymentHeaderId: string,
    payload: {
      paidDate: string;
      amount: number;
      method: string;
      memo?: string;
      // REQ-030 手順4b: 不足を差額として消込に含める
      adjustment?: { reason: AdjustmentReason; amount: number };
    },
  ) => Promise<boolean>;
  // REQ-026: 支払の承認が ON の時は、承認済みになるまで支払の記録をできなくし、承認申請のボタンを出す
  approvalEnabled?: boolean;
  onSubmitForApproval?: (id: string) => void;
  // TSK-020: 支払消込の記録は支払の登録の権限で確かめる(サーバーの /:id/disbursements と同じ)
  canRecordDisbursement?: boolean;
  // REQ-030 手順2: 支払消込の取消・支払の削除(削除の権限がある時だけ渡す)
  onCancelDisbursement?: (paymentHeaderId: string, disbursementId: string) => Promise<boolean>;
  onDeletePayment?: (paymentHeaderId: string) => Promise<boolean>;
  // REQ-030 手順4b: 支払消込の承認が有効か(有効な時は、未消込額を超える支払を記録できない。無効なら超えた分を仮払金(単体支払)にする)
  disbursementApprovalEnabled?: boolean;
  // REQ-030 手順4b: 合計がマイナスの支払への、仕入先からの返金(登録・削除。それぞれの権限がある時だけ渡す)
  onRegisterRefund?: (payload: RefundPayload) => Promise<boolean>;
  onDeleteRefund?: (paymentHeaderId: string, refundId: string) => Promise<boolean>;
}

// Item10 Phase5: 支払内容の確認・手動消込入力を行う詳細モーダル(PDF発行は仕入側に無いため対象外)
export function PaymentDetailModal({
  detail,
  onClose,
  onRecordDisbursement,
  approvalEnabled = false,
  onSubmitForApproval,
  canRecordDisbursement = true,
  onCancelDisbursement,
  onDeletePayment,
  disbursementApprovalEnabled = false,
  onRegisterRefund,
  onDeleteRefund,
}: PaymentDetailModalProps) {
  const confirm = useConfirm();
  const [paidDate, setPaidDate] = useState(
    todayJst(),
  );
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("BANK_TRANSFER");
  const [memo, setMemo] = useState("");
  // REQ-030 手順4b: 不足を差額として消込に含めるか、その理由
  const [includeAdjustment, setIncludeAdjustment] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState<AdjustmentReason>("FEE");
  const [showRefund, setShowRefund] = useState(false);
  // BUG-087: 記録に成功するたびに増やし、Modal の「未保存の編集」の印を消す(商談の BUG-081 と同じ形)
  const [savedVersion, setSavedVersion] = useState(0);

  if (!detail) return null;

  const remaining = Math.max(detail.totalAmount - detail.reconciledAmount, 0);
  // REQ-018: 承認待ちの支払(消込額にはまだ入っていない)。記録できるのは、承認待ちの分も引いた残り
  const pendingAmount = pendingApprovalAmount(detail.disbursements);
  const recordable = Math.max(remaining - pendingAmount, 0);
  // REQ-030 手順4b: 未消込額を超える支払は、支払消込の承認が無効なら超えた分を仮払金(単体支払)にして記録する。有効なら記録できない
  const isOverRemaining = Number(amount) > recordable;
  const blocksOverRemaining = isOverRemaining && disbursementApprovalEnabled;
  // REQ-030 手順4b: 支払が未消込額(承認待ちを除く)より少ない時は、差額を消込に含めて消込済みにできる
  const shortfall = Number(amount) > 0 && Number(amount) < recordable ? recordable - Number(amount) : 0;
  // REQ-030 手順4b: 合計がマイナスの支払の、返金を登録できる残り(払いすぎの額から承認待ちの返金を引く)
  const refunds = detail.refunds ?? [];
  const pendingRefund = refunds.filter((r) => r.approvalStatus === "PENDING").reduce((sum, r) => sum + r.amount, 0);
  // 前払の支払(ADVANCE)の返金: 支払った前渡金から、差額(adjustment)を除いた額に、承認待ちの返金を引いた額まで返してもらえる
  const isAdvance = detail.paymentType === "ADVANCE";
  const adjustedTotal = detail.disbursements
    .filter((d) => (d.approvalStatus ?? "APPROVED") === "APPROVED" || d.approvalStatus === "PENDING_DELETION")
    .reduce((sum, d) => sum + (d.adjustmentAmount ?? 0), 0);
  const refundable = isAdvance
    ? Math.max(detail.reconciledAmount - adjustedTotal - pendingRefund, 0)
    : detail.totalAmount < 0
      ? Math.max(detail.reconciledAmount - detail.totalAmount - pendingRefund, 0)
      : 0;
  // BUG-094: 支払額が0円(相殺・赤伝など)で未完了の支払は、金額を入力せずに0円で完了にできる
  // REQ-026: 承認が ON の時、承認済みになるまで支払の記録はできない
  const awaitingApproval = approvalEnabled && detail.status !== "APPROVED";
  // REQ-030 手順4b: 合計がマイナスの支払は、0円の支払ではなく返金で完了にする
  const canCompleteWithZero =
    !awaitingApproval &&
    detail.totalAmount >= 0 &&
    remaining === 0 &&
    pendingAmount === 0 &&
    detail.reconciliationStatus !== "RECONCILED";

  const handleSubmitDisbursement = async () => {
    const amountNumber = Number(amount);
    if (!amountNumber || amountNumber <= 0) return;
    if (
      isOverRemaining &&
      !(await confirm(
        `支払額 ¥${amountNumber.toLocaleString()} は未消込額 ¥${recordable.toLocaleString()} を超えています。\n超えた ¥${(amountNumber - recordable).toLocaleString()} は仮払金(単体支払)として登録します。よろしいですか？`,
      ))
    ) {
      return;
    }
    const success = await onRecordDisbursement(detail.id, {
      paidDate,
      amount: amountNumber,
      method,
      memo: memo || undefined,
      ...(includeAdjustment && shortfall > 0 ? { adjustment: { reason: adjustmentReason, amount: shortfall } } : {}),
    });
    if (success) {
      setAmount("");
      setMemo("");
      setIncludeAdjustment(false);
      setSavedVersion((v) => v + 1);
    }
  };

  const handleCompleteWithZero = async () => {
    const success = await onRecordDisbursement(detail.id, {
      paidDate,
      amount: 0,
      method,
      memo: memo || undefined,
    });
    if (success) {
      setMemo("");
      setSavedVersion((v) => v + 1);
    }
  };

  return (
    <Modal
      title={
        <>
          📄 支払詳細 [{detail.id}]
          {detail.paymentType === "ADVANCE" && (
            <span className="ml-2 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
              前払の支払(発注 {detail.orderId})
            </span>
          )}
          <span className="block text-[11px] font-normal text-slate-600">
            {detail.title || "(件名未設定)"}
          </span>
        </>
      }
      size="2xl"
      onClose={onClose}
      warnOnDiscard
      discardResetKey={savedVersion}
    >
      {/* 進捗確認(閲覧専用)に表示される完了/進行中の手動設定。この画面の更新権限がある場合のみ変更できる */}
      <DocumentCompletionControl stageKey="payment" documentId={detail.id} />

      <div className="grid grid-cols-2 gap-3 bg-slate-50 rounded-lg p-3.5 border border-slate-200/80 text-xs">
        <div>
          <span className="text-slate-600 font-bold block">支払日</span>
          <span className="font-bold text-slate-800">
            {detail.paymentDate?.split("T")[0]}
          </span>
        </div>
        <div>
          <span className="text-slate-600 font-bold block">方式</span>
          <span className="font-bold text-slate-800">
            {detail.mode === "PER_TRANSACTION" ? "都度支払" : "締め支払"}
          </span>
        </div>
        <div>
          <span className="text-slate-600 font-bold block">合計金額(税込)</span>
          <span className="font-mono font-black text-indigo-600">
            ¥{detail.totalAmount.toLocaleString()}
          </span>
        </div>
        <div>
          <span className="text-slate-600 font-bold block">消込済/未消込</span>
          <span className="font-mono font-bold text-slate-800">
            ¥{detail.reconciledAmount.toLocaleString()} / ¥
            {remaining.toLocaleString()}
          </span>
          {pendingAmount > 0 && (
            <span className="block font-mono font-bold text-amber-800">承認待ち ¥{pendingAmount.toLocaleString()}</span>
          )}
        </div>
      </div>

      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-600 border-b border-slate-200">
          対象明細
        </div>
        <div className="divide-y divide-slate-100">
          {detail.items.map((item) => (
            <div
              key={item.id}
              className="flex justify-between items-center px-3 py-2 text-xs"
            >
              {item.purchaseRecognitionId ? (
                <span className="flex items-center gap-2">
                  <span className="font-mono font-bold text-indigo-600">
                    {item.purchaseRecognitionId}
                  </span>
                  <span className="text-slate-600">
                    {item.purchaseRecognition?.recognitionDate?.split("T")[0]}
                  </span>
                  {item.advanceOrder && (
                    <span
                      className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded"
                      title={`発注[${item.advanceOrder.id}]で前払済み(¥${item.advanceOrder.totalAmount.toLocaleString()})`}
                    >
                      前払済み
                    </span>
                  )}
                </span>
              ) : item.itemReceiptId ? (
                <span className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-sky-600 bg-sky-50 px-1.5 py-0.5 rounded">
                    検収
                  </span>
                  <span className="font-mono font-bold text-indigo-600">
                    {item.itemReceiptId}
                  </span>
                  <span className="text-slate-600">
                    {item.itemReceipt?.receivedDate?.split("T")[0]}
                  </span>
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded">
                    直接入力
                  </span>
                  <span className="text-slate-700">{item.itemName}</span>
                </span>
              )}
              <span className="font-mono font-bold text-slate-800">
                ¥{item.amount.toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {awaitingApproval && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="font-bold">
            {detail.status === "PENDING_APPROVAL"
              ? "🟡 承認申請中です。承認されると支払を記録でき、総合振込データの対象になります"
              : "承認機能が有効なため、支払を記録する前(総合振込データを作る前)に承認の申請が必要です"}
          </span>
          {detail.status === "DRAFT" && onSubmitForApproval && (
            <Button variant="primary" onClick={() => onSubmitForApproval(detail.id)}>
              📨 承認を申請する
            </Button>
          )}
        </div>
      )}

      {canRecordDisbursement && (
      <div className="border border-slate-200 rounded-lg p-3.5 space-y-3">
        <h4 className="text-xs font-bold text-slate-700">
          💰 支払消込を記録する
        </h4>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col space-y-1">
            <label className="text-[10px] font-bold text-slate-800">
              支払日
            </label>
            <input
              type="date"
              className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900"
              value={paidDate}
              onChange={(e) => setPaidDate(e.target.value)}
            />
          </div>
          <div className="flex flex-col space-y-1">
            <label className="text-[10px] font-bold text-slate-800">
              支払額
            </label>
            <input
              type="number"
              className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={String(remaining)}
            />
          </div>
          <div className="flex flex-col space-y-1">
            <label className="text-[10px] font-bold text-slate-800">
              支払方法
            </label>
            <select
              className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {Object.entries(METHOD_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col space-y-1">
            <label className="text-[10px] font-bold text-slate-800">メモ</label>
            <input
              type="text"
              className="w-full border border-slate-300 p-2 text-base sm:text-xs rounded bg-white text-slate-900"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          </div>
        </div>
        {blocksOverRemaining && (
          <p className="text-[11px] font-bold text-red-700">
            ⚠️ 未消込額(¥{recordable.toLocaleString()}{pendingAmount > 0 ? "、承認待ちを除く" : ""})を超える金額は記録できません(超える分は単体支払として登録してください)。
          </p>
        )}
        {isOverRemaining && !blocksOverRemaining && (
          <p className="text-[11px] font-bold text-amber-800">
            未消込額(¥{recordable.toLocaleString()})を超えた分は、仮払金(単体支払)として登録します。
          </p>
        )}
        {shortfall > 0 && !awaitingApproval && (
          <div className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAdjustment}
                onChange={(e) => setIncludeAdjustment(e.target.checked)}
                className="w-4 h-4"
              />
              不足の ¥{shortfall.toLocaleString()} を差額として消込に含め、消込済みにする
            </label>
            {includeAdjustment && (
              <label className="flex items-center gap-2 text-xs text-slate-800">
                差額の理由
                <select
                  value={adjustmentReason}
                  onChange={(e) => setAdjustmentReason(e.target.value as AdjustmentReason)}
                  className="border border-slate-300 p-1.5 text-base sm:text-xs rounded bg-white text-slate-900"
                  aria-label="差額の理由"
                >
                  {Object.entries(ADJUSTMENT_REASON_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <span className="text-slate-700">(差額の仕訳は理由ごとの勘定で自動で作ります)</span>
              </label>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          {canCompleteWithZero && (
            <Button variant="secondary" onClick={handleCompleteWithZero}>
              0円で消込を完了する
            </Button>
          )}
          <Button
            variant="success"
            onClick={handleSubmitDisbursement}
            disabled={awaitingApproval || !amount || Number(amount) <= 0 || blocksOverRemaining}
          >
            支払を記録する
          </Button>
        </div>
      </div>
      )}

      {detail.disbursements.length > 0 && (
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="bg-slate-50 px-3 py-2 text-[11px] font-bold text-slate-600 border-b border-slate-200">
            支払消込履歴
          </div>
          <div className="divide-y divide-slate-100">
            {detail.disbursements.map((d) => (
              <div
                key={d.id}
                className="flex justify-between items-center px-3 py-2 text-xs"
              >
                <span className="text-slate-600">
                  {d.paidDate?.split("T")[0]}
                </span>
                <span className="text-slate-600">
                  {METHOD_LABELS[d.method] || d.method}
                </span>
                <span className="flex items-center gap-1.5 font-mono font-bold text-slate-800">
                  <ReconciliationApprovalBadge status={d.approvalStatus} />
                  ¥{d.amount.toLocaleString()}
                  {(d.adjustmentAmount ?? 0) > 0 && (
                    <span className="text-[11px] font-bold text-slate-700">
                      + 差額 ¥{(d.adjustmentAmount ?? 0).toLocaleString()}({ADJUSTMENT_REASON_LABELS[d.adjustmentReason ?? "OTHER"]})
                    </span>
                  )}
                </span>
                {onCancelDisbursement &&
                  ((d.approvalStatus ?? "APPROVED") === "APPROVED" || d.approvalStatus === "REMANDED") && (
                    <button
                      type="button"
                      onClick={() => void onCancelDisbursement(detail.id, d.id)}
                      className="text-[11px] font-bold text-red-700 hover:underline cursor-pointer"
                    >
                      取消
                    </button>
                  )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* REQ-030 手順4b: 合計がマイナスの支払は、仕入先からの返金で残りが0円になると消込済みになる */}
      {/* REQ-030 手順6: 前払の支払(ADVANCE)は、合計がプラスでも支払った前渡金を仕入先から返金してもらえる */}
      {(detail.totalAmount < 0 || isAdvance) && (
        <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-800">
              {isAdvance ? "💴 前渡金の返金(前払の支払)" : "💴 返金(合計がマイナスの支払)"}
            </h4>
            {onRegisterRefund && refundable > 0 && (
              <Button size="sm" onClick={() => setShowRefund(true)}>
                返金を登録
              </Button>
            )}
          </div>
          {isAdvance ? (
            <p className="text-[11px] text-slate-700">
              返金を登録できる残り: <span className="font-mono font-bold">¥{refundable.toLocaleString()}</span>
              (支払った前渡金から返してもらった額を引いたもの。返金を登録すると発注は前払済みでなくなります。元の発注で仕入を作った後は返金を登録できません)
            </p>
          ) : (
            <p className="text-[11px] text-slate-700">
              返金を登録できる残り: <span className="font-mono font-bold">¥{refundable.toLocaleString()}</span>
              (仕入先からの返金で残りが0円になると消込済みになります)
            </p>
          )}
          {refunds.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded">
              {refunds.map((r) => (
                <div key={r.id} className="flex justify-between items-center px-3 py-2 text-xs">
                  <span className="font-mono text-slate-700">{r.id}</span>
                  <span className="text-slate-700">{r.refundDate?.split("T")[0]}</span>
                  <span className="flex items-center gap-1.5 font-mono font-bold text-slate-800">
                    <ReconciliationApprovalBadge status={r.approvalStatus} />¥{r.amount.toLocaleString()}
                  </span>
                  {onDeleteRefund && r.approvalStatus !== "PENDING" && (
                    <button
                      type="button"
                      onClick={() => void onDeleteRefund(detail.id, r.id)}
                      className="text-[11px] font-bold text-red-700 hover:underline cursor-pointer"
                    >
                      削除
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {showRefund && onRegisterRefund && (
        <RefundRegisterModal
          sourceType="PAYMENT"
          sourceId={detail.id}
          maxAmount={refundable}
          onClose={() => setShowRefund(false)}
          onSubmit={onRegisterRefund}
        />
      )}

      {/* REQ-030 手順2: 下書きで、支払消込が1件も無い支払だけ削除できる(つないでいた仕入は未払に戻る) */}
      {onDeletePayment && detail.status === "DRAFT" && detail.disbursements.length === 0 && (
        <div className="flex justify-end">
          <Button variant="danger" onClick={() => void onDeletePayment(detail.id)}>
            🗑️ この支払を削除する
          </Button>
        </div>
      )}
    </Modal>
  );
}
