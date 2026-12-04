// SWR の使い方(画面のデータ読み込みの決まり)。
//
// 1. 読み込みは useSWR(key) で書く。key は API の URL(クエリを含む文字列)。読まない時は null を渡す。
//    読み込み関数は swr-provider.tsx の swrFetcher(apiFetch と同じ。失敗時は Backend の message、無ければ既定の文言)。
// 2. データの種類ごとに preset を選ぶ(options に指定して useSWR に渡す)。
//    - MASTER_SWR_OPTIONS: マスタ(単位・取引先など。参照が多く、変更は少ない)。
//      一度読んだ key は5分間、画面を開き直しても取り直さない(キャッシュの期限の代わり)。
//    - DOCUMENT_SWR_OPTIONS: 伝票(見積・受注・売上など。状態が頻繁に変わる)。
//      2秒以内の重複する読み込みだけ防ぐ(短い間の二重読み込みを防ぐ目的で、長くは残さない)。
// 3. 保存・削除・承認・無効化の後は、変えた画面の key を mutate() で読み直す。
//    5分キャッシュが残ったままだと、別の状態・ページの一覧が古いまま表示されるため。
//    (一覧は、今の画面は読み直し、他の状態・ページの一覧は次に開く時に取り直す。use-paginated-list.ts の refetch を参照)
// 4. 共通の設定(swr-provider.tsx): ウィンドウに戻った時・ネットワークが戻った時・一定時間ごとの読み直しはしない。
//    失敗した時は自動で再試行しない(API の回数を増やさない。無料プランのリクエスト上限のため)。
// 5. 注意: 別の画面・別のユーザーの変更は、5分以内なら画面に反映されない(MASTER の場合)。
//    画面の再読み込み(F5)で必ず取り直す。
import type { SWRConfiguration } from "swr";

const MINUTE_MS = 60 * 1000;

/** マスタ(参照が多く、変更は少ない)。5分以内の同じ key の読み込みは行わない */
export const MASTER_SWR_OPTIONS: SWRConfiguration = {
  dedupingInterval: 5 * MINUTE_MS,
};

/** 伝票(状態が頻繁に変わる)。2秒以内の重複する読み込みだけ防ぐ */
export const DOCUMENT_SWR_OPTIONS: SWRConfiguration = {
  dedupingInterval: 2_000,
};
