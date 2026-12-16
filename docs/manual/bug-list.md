# バグ票(未対応の不具合・課題・要望)

Staging での確認や点検で見つかった、**まだ直していない**項目の一覧です。直す内容・順番は相談して決めます。

- 1行が1つの未対応の項目です。直し終わったら行を削除します(経緯と修正の内容は Git の履歴に残ります)。
- 仕組みや決まりは設計書に書きます([全体設計](../architecture/overview.md)・[Backend の設計](../architecture/backend.md)など)。この一覧には、これから直す・決める項目だけを書きます。
- 現状のままにすると決めたことは設計書に、本番を作る時の作業は [README の6章](../../README.md#6-本番の構築)に書き、この一覧には残しません。
- 状態: `未対応`(相談前) / `対応予定`(直すことに決定) / `一部対応`(残りがある) / `確認待ち`(修正して Staging に反映済み。実機での確認待ち)
- 優先度: `高`(業務が止まる・データが壊れる) / `中`(回避できるが支障がある) / `低`(見た目・分かりにくさ・まれな操作)
- 採番: 不具合は `BUG-nnn`、要望は `REQ-nnn`、保守の課題は `TSK-nnn`、CPU 時間の上限対策は `PERF-nn`。
- 行だけで足りない項目は、一覧の下に「詳細」の節を作ります。

## 未対応の一覧

| ID | 状態 | 優先度 | 分類 | 内容 | 残り・決めること |
| --- | --- | --- | --- | --- | --- |
| TSK-007 | 一部対応 | 中 | 依存(backend・frontend) | npm audit は backend・frontend とも0件(2026-12-16。drizzle-kit の中の esbuild を overrides で 0.25 に差し替え、範囲内のパッチ版を更新) | 上げていないもの: sanitize-html 2.18.2(CDATA を含む入力の無害化のテストの期待値が変わる見込み)、hono-openapi 1.6(@hono/standard-validator・@standard-community/standard-json も上げる必要があり、API ドキュメントの出力も変わる)、wrangler 4.173(vitest-pool-workers が 4.123.0 を固定していて、frontend の wrangler が下がる)、next 16.4.6(安全上の理由は無い)。メジャー版(hono 5・vitest 5・eslint 10 など)は別に相談 |
| TSK-014 | 一部対応 | 中 | backend の lint・型チェック | backend の型チェック(`typecheck`)は追加済み | backend の lint は、typescript-eslint が TypeScript 7 に対応するまで待つ。CI(GitHub Actions)は作らない(決定) |
| TSK-031 | 未対応 | 低 | 開発の道具(Cloudflare CLI) | Cloudflare の新しい公式 CLI(`cf`。2026-09-28 にベータ公開)は wrangler の後継の予定。ベータの間は設定の形(`cloudflare.config.ts`)やコマンドが変わりうる。Worker のデプロイ・ローカル起動は cf の中から wrangler を呼び、テスト(vitest-pool-workers)も wrangler が要るため、今は wrangler のまま(2026-12-16 決定) | cf のベータが終わり、wrangler の最後のメジャー版が出たら移行を検討する。確かめること: Staging の環境の指定・`--dry-run`・Secrets Store・Queues・Service Binding・Next.js のデプロイ・D1 の指定(名前ではなく ID)。直す所はスクリプト・設定・コード15〜20か所と文書約10ファイル(`infra/scripts/d1-backup.mjs` は wrangler の場所を直接指定している) |
