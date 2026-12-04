import * as v from "valibot";

// 分析: 売掛・買掛の残高(GET /api/analytics/balances)の入力・応答の定義。
// 金額は円(整数)。経過日数は、請求日(売上の計上日)・計上日から基準日までの日数(日本時間の日付で数える)。

export const BALANCE_KINDS = ["receivable", "payable"] as const;
export type BalanceKind = (typeof BALANCE_KINDS)[number];

// YYYY-MM-DD で、実在する日付だけを通す(2026-02-30 などは不可)
function isRealYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const BalancesQuerySchema = v.object({
  // 基準日(省略時は日本時間の今日)
  asOf: v.optional(v.pipe(v.string(), v.check(isRealYmd, "基準日は YYYY-MM-DD の日付で指定してください"))),
  // receivable = 売掛(得意先ごと) / payable = 買掛(仕入先ごと)。省略時は receivable
  kind: v.optional(v.picklist(BALANCE_KINDS, "種類は receivable か payable で指定してください"), "receivable"),
});
export type BalancesQuery = v.InferOutput<typeof BalancesQuerySchema>;

// 経過日数の区分(0-30 / 31-60 / 61-90 / 91日以上)の金額。売上日(売掛は請求日)・仕入日からの日数
const agingFields = {
  aging0To30: v.number(),
  aging31To60: v.number(),
  aging61To90: v.number(),
  aging91Plus: v.number(),
};

// 支払期日からの区分の金額。期日前 / 期日超過 1〜30日 / 31〜60日 / 61〜90日 / 91日以上 / 期日未設定
// (期日: 売掛は請求日の月から、買掛は仕入日と締め日から、支払月・支払日で求める。期日が基準日当日の残は期日前に入る)
const dueFields = {
  dueNotYet: v.number(),
  dueOverdue1To30: v.number(),
  dueOverdue31To60: v.number(),
  dueOverdue61To90: v.number(),
  dueOverdue91Plus: v.number(),
  dueUnset: v.number(),
};

export const receivableBalanceRowSchema = v.object({
  partnerId: v.string(),
  partnerName: v.nullable(v.string()),
  ...agingFields,
  ...dueFields,
  // 請求残 = 区分の合計(請求の 合計 − 消込済み − 承認申請中の入金)
  billingBalance: v.number(),
  // うち前受請求(billing_type が ADVANCE の請求の残)
  advanceBillingBalance: v.number(),
  // 未請求の売上(承認済み・billing_status が UNBILLED の売上の税込額。返品等は差し引く)
  unbilledSales: v.number(),
  // 仮受(未紐づけの入金。単体入金で未紐づけ・未充当・未返金の残)
  unappliedReceipts: v.number(),
});

export const receivableBalanceTotalsSchema = v.object({
  ...agingFields,
  ...dueFields,
  billingBalance: v.number(),
  advanceBillingBalance: v.number(),
  unbilledSales: v.number(),
  unappliedReceipts: v.number(),
});

export const payableBalanceRowSchema = v.object({
  partnerId: v.string(),
  partnerName: v.nullable(v.string()),
  ...agingFields,
  ...dueFields,
  // 買掛残 = 区分の合計(承認済み・未払い(payment_status が UNPAID)の仕入の税込額。返品等は差し引く)
  payableBalance: v.number(),
  // 仮払(未紐づけの支払。単体支払で未紐づけ・未返金の残)
  unappliedDisbursements: v.number(),
});

export const payableBalanceTotalsSchema = v.object({
  ...agingFields,
  ...dueFields,
  payableBalance: v.number(),
  unappliedDisbursements: v.number(),
});

export const receivableBalancesResponseSchema = v.object({
  kind: v.literal("receivable"),
  asOf: v.string(),
  rows: v.array(receivableBalanceRowSchema),
  totals: receivableBalanceTotalsSchema,
  notes: v.array(v.string()),
});

export const payableBalancesResponseSchema = v.object({
  kind: v.literal("payable"),
  asOf: v.string(),
  rows: v.array(payableBalanceRowSchema),
  totals: payableBalanceTotalsSchema,
  notes: v.array(v.string()),
});

export const balancesResponseSchema = v.variant("kind", [receivableBalancesResponseSchema, payableBalancesResponseSchema]);
export type BalancesResponse = v.InferOutput<typeof balancesResponseSchema>;
export type ReceivableBalanceRow = v.InferOutput<typeof receivableBalanceRowSchema>;
export type PayableBalanceRow = v.InferOutput<typeof payableBalanceRowSchema>;

// 買掛の注記(支払は「支払済みか」の2値のため、一部だけ払った仕入は全額が残として出る)
export const PAYABLE_BALANCE_NOTE =
  "買掛は仕入の支払済みか(payment_status)の2値で判定するため、一部だけ支払った仕入は、その支払の分を差し引かず全額を残高に含めます。";
