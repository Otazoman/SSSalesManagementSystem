// 商談の一括書き込み(CSV取込)で、1文に詰める行数(D1 は1文あたりのバインド変数が100個まで)。
//
// TSK-016: 以前はここで「batch の中の書き込み文数」を30本までに抑えていた(Cloudflare 無料プランの
// 「1回の呼び出しで D1 クエリ50本」を、batch の中の各文も1本と数えていたため)。現在の Cloudflare の説明
// (developers.cloudflare.com/d1/platform/limits、2026-11-20 更新、2026-11-28 確認)では、db.batch() はまとめて1本と数え、
// batch の中の文の数の上限も無い(batch 全体が30秒以内に終わること)。そのため文の数の上限はやめ、取込の行数(500行)だけで制限する。
// 数値は変わり得るので、変更する際は上記ページを再確認すること。

// 1文に詰める行数(バインド変数100個以内): 商談14列・面談者7列・タスク8列・見積紐づけ5列
// 商談の group_id(REQ-034)は CSV 取込では値を入れない(省略)。drizzle は省略した列を null のリテラルにし、
// バインド変数に数えないため、商談の行数は変えない(7行×14変数=98個)。group_id を値として入れる時はこの数を見直すこと
export const DEALS_PER_STATEMENT = 7;
export const ATTENDEES_PER_STATEMENT = 14;
export const TASKS_PER_STATEMENT = 12;
export const QUOTES_PER_STATEMENT = 20;
// 既存商談の従属行を消すDELETE(dealIdのIN句)は、1文に80件まで
export const DELETE_IDS_PER_STATEMENT = 80;
