"use client";

// 月別総平均法の説明(画面の上の注意書き)。計算の仕組みと、締め直しが必要になる場合
export function MethodNote() {
  return (
    <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-2 text-xs text-slate-800">
      <h2 className="text-sm font-bold text-slate-900">月別総平均法について</h2>
      <p>
        締めた月ごとに、<span className="font-bold">(月初の金額 + 月中の仕入の金額) ÷ (月初の数量 + 月中の仕入の数量)</span> で単価を出します。
        仕入のたびに単価を更新する移動平均法ではありません。単価は会社全体で1つ(倉庫ごとには分けません)です。
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>仕入は、仕入日(日本時間)の月で数えます。通常仕入は数量と金額を増やし、返品・赤伝は数量と金額を減らします。値引は金額だけを減らし、数量は動かしません。</li>
        <li>月末の数量は、在庫の動き(全倉庫の合計)から求めます。</li>
        <li>まだ締めていない月の在庫の評価(在庫の分析の「月別総平均法」)は、最後に締めた月の単価を使います。</li>
        <li>締めた後に仕入を追加・変更・削除したら、その月から締め直してください(一覧に「締め直してください」と出ます)。期首の単価の CSV を変えた時も同じです。</li>
      </ul>
    </section>
  );
}
