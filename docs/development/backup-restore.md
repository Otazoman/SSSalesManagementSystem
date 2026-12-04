# バックアップと復元の手順(runbook)

D1(データベース)・R2(ファイル)・KV(設定)を、どう残し、どう戻すかの手順書です。
自動化はしていません。作業はすべて、手元の端末から `wrangler` などのコマンドで行います。

- 確認した wrangler のバージョン: `packages/backend` の `wrangler` 4.169.0(`--help` で確認)
- 確認日: 2026-12-03(手順書の作成)・2026-12-04(Staging での練習。[6-1](#6-1-2026-12-04-の練習の結果staging))
- 本書のコマンドは、データベース名・バケット名・ID をプレースホルダーで書いています。実際の ID は書かないでください。
- `<NAME>` は D1 のデータベース名、`<BUCKET>` は R2 のバケット名、`<ACCOUNT_ID>` はアカウント ID です。
- Staging の場合は `--env staging` を付けます。本番は付けません(README の2章の表を参照)。
- 本書の中で **要確認** と書いた箇所は、公式ドキュメントまたは実機で確かめていない内容です。実行する前に確認してください。

関連: [変更を反映する流れ](release.md)・[全体設計](../architecture/overview.md)・[インフラ(Terraform)](../../infra/README.md)・[README の8章(ロールバック)](../../README.md#8-問題が起きたときロールバック)

---

## 0. まずこれ(普段の手順)

普段は、次の3つの場合を覚えておけば足ります。詳しい注意は後ろの節を読んでください。

### 0-1. 間違えて消した・壊した → D1 Time Travel

D1 の Time Travel で、過去の時点に戻します。戻せるのは **7日前まで** です(Free プラン。[2-1](#2-1-保存期間))。

```bash
cd packages/backend
npx wrangler d1 time-travel info <NAME> --timestamp=<UNIX秒 または RFC3339>   # 戻したい時点を確認(読み取りだけ)
npx wrangler d1 time-travel restore <NAME> --timestamp=<UNIX秒 または RFC3339>
```

- restore のあとに出る**新しい bookmark を必ず控えてください**。戻した操作を取り消すときに使います(手順は [2-3](#2-3-手順) の 4)。
- 戻すと、データベースの中身が丸ごと置き換わります。実行中の処理は中断されます。
- Staging の `my-erp-shared-db-staging` を戻すと、5つのバインディング(`DB_LOG`・`DB_OTP`・`DB_JOURNAL`・`DB_DEALS`・`DB_UI`)が同時に戻ります。
- 注意の詳細は [2-2](#2-2-戻すときの注意) と [2-4](#2-4-staging-の場合) を読んでください。

### 0-2. 定期の保険 → 書き出し(D1・KV・R2)

Time Travel は7日より前には戻せません。そこで、別の保険として、定期的に Cloudflare の外へ書き出します。

**提案(決定事項ではありません): 週1回以上、7日を空けない。** 書き出しは、業務時間外に行ってください。

- **D1**: 物理データベースごとに1回ずつ書き出します。Staging は2回(`my-erp-db-staging`・`my-erp-shared-db-staging`)、本番は6回です([1-1](#1-1-d1データベース) の表)。

```bash
cd packages/backend
npx wrangler d1 export <NAME> --remote --output=<保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql --compatibility=d1
```

- `--remote` と `--compatibility=d1` を必ず付けてください。書き出し中、同じデータベースへの問い合わせは止まります。
- `--compatibility=d1` は、既定の値が確かめられていないため、毎回明示します([3-2](#3-2-d1-の書き出し))。
- **KV**: `config` キーだけを書き出します(`KV_PERMISSIONS` は対象外。[1-3](#1-3-kv設定))。

```bash
npx wrangler kv key get "config" --binding=COMPANY_SETTINGS --remote > <保存先>/kv/config_<YYYYMMDD-HHMM>.json
```

- Staging は `--env staging` を付けます。
- **R2**: `SYSTEM_BUCKET`(帳票用のフォント・ロゴ・印影)は、リポジトリに入っています。戻すときは、README の [5-8](../../README.md#5-8-帳票用のフォントロゴ印影をアップロードする)(Staging)・[6-8](../../README.md#6-8-帳票用のフォントロゴ印影をアップロードする)(本番)の `wrangler r2 object put` の3つで戻せます。
- 添付ファイルのバケット(残りの14個)は、必要なときだけ [付録 A](#付録-a-r2-の添付ファイルのコピーrclone) の rclone で取り出します。
- 保存先は、Cloudflare の外(社内の NAS など)にしてください。Git には入れないでください。保存の決まりは [3-1](#3-1-保存場所と名前)、件数の記録は [3-5](#3-5-件数の記録マニフェスト) を参照してください。

### 0-3. 大きな事故のとき → 新しいデータベースへ取り込む

Time Travel の7日より前の状態に戻す必要がある場合や、データベースそのものが消えた場合は、[4. 戻す(復元)](#4-戻す復元) の手順で、新しい空のデータベースへ取り込みます。
取り込む前に、書き出した SQL を `infra/scripts/d1-reorder-export.mjs` で並べ直します([4-2a](#4-2a-取り込む前の-sql-の並べ直しスクリプト))。並べ直さないと、取り込みは失敗します。

> 新しいデータベースを作る・バインディングを切り替えるのは、Cloudflare の設定の変更です。**実行前に、ユーザーの承認が必要です。**

---

## 1. 何を残すか

### 1-1. D1(データベース)

バインディングと、本番のデータベース名は次のとおりです(`wrangler.jsonc.example` と `infra/terraform/modules/cloudflare-resources/variables.tf` の既定値)。

| バインディング | 本番のデータベース名 | 内容 |
|---|---|---|
| `DB` | `my-erp-db` | 業務データ(マスタ・伝票・在庫・承認・ユーザーなど) |
| `DB_LOG` | `my-erp-log-db` | 監査ログ |
| `DB_OTP` | `my-erp-otp-db` | 取引先向けダウンロードの OTP |
| `DB_JOURNAL` | `my-erp-journal-db` | 仕訳データ |
| `DB_DEALS` | `my-erp-deals-db` | 商談(営業活動) |
| `DB_UI` | `my-erp-ui-db` | お知らせ・画面説明・ユーザーの表示設定 |

**Staging では物理データベースが2つだけです。**

| 物理データベース名(Staging) | 指しているバインディング |
|---|---|
| `my-erp-db-staging` | `DB` |
| `my-erp-shared-db-staging` | `DB_LOG`・`DB_OTP`・`DB_JOURNAL`・`DB_DEALS`・`DB_UI`(5つ) |

- Staging で `my-erp-shared-db-staging` を1回戻すと、**5つのバインディングのデータが同時に戻ります**。監査ログだけ、OTP だけを戻すことはできません。
- 本番は6つの別々のデータベースです。1つずつ戻せます。
- 書き出し(backup)も、Staging は2回(物理データベースごと)、本番は6回です。

D1 には `d1_migrations` というテーブル(適用済みの migration の記録)があります。書き出しや復元の対象に含まれます。詳しくは [4-3](#4-3-migration-の記録d1_migrationsの扱い) を参照してください。

### 1-2. R2(ファイル)

`wrangler.jsonc.example` と `infra/terraform/modules/cloudflare-resources/main.tf` の定義では、R2 のバケットは **15個** です。Staging は名前の末尾に `-staging` が付きます。

| バインディング | 本番のバケット名 |
|---|---|
| `SYSTEM_BUCKET` | `system` |
| `QUATES_BUCKET` | `my-erp-quates-attachments` |
| `PRODUCTS_BUCKET` | `my-erp-products-attachments` |
| `PARTNERS_BUCKET` | `my-erp-partners-attachments` |
| `WAREHOUSES_BUCKET` | `my-erp-warehouses-attachments` |
| `SHIPMENT_INSTRUCTIONS_BUCKET` | `my-erp-shipment-instructions-attachments` |
| `RECEIPT_INSTRUCTIONS_BUCKET` | `my-erp-receipt-instructions-attachments` |
| `PURCHASE_REQUISITIONS_BUCKET` | `my-erp-purchase-requisitions-attachments` |
| `PURCHASE_ORDERS_BUCKET` | `my-erp-purchase-orders-attachments` |
| `SALES_ORDERS_BUCKET` | `my-erp-sales-orders-attachments` |
| `SALES_INVOICES_BUCKET` | `my-erp-sales-invoices-attachments` |
| `BILLING_BUCKET` | `my-erp-billing-attachments` |
| `PURCHASE_RECOGNITIONS_BUCKET` | `my-erp-purchase-recognitions-attachments` |
| `ACCEPTANCE_INSPECTIONS_BUCKET` | `my-erp-acceptance-inspections-attachments` |
| `DELIVERY_NOTES_BUCKET` | `my-erp-delivery-notes-attachments` |
| `DEALS_BUCKET` | `my-erp-deals-attachments` |

- `SYSTEM_BUCKET` には、帳票用のフォント・ロゴ・印影が入っています。欠けると帳票が出ないので、必ず残してください。
- `QUATES_BUCKET` と `SYSTEM_BUCKET` には、機能別バケットに移る前の旧ファイルが入っています(フォールバック読み取り)。
- `wrangler.jsonc.example` にある `DEALS_BUCKET` の定義は、`infra/terraform` の定義と同じ名前です。

### 1-3. KV(設定)

| 名前空間 | 残すか | 理由 |
|---|---|---|
| `COMPANY_SETTINGS`(本番の名前: `my-erp-company-settings`) | **残す** | 会社・システム設定(`config` キーの JSON。監査ログの保存期間、承認機能の有効・無効、メールのバッチサイズなど)。パスワード再設定の一時トークンも入るが、期限切れのものは戻さなくてよい |
| `KV_PERMISSIONS`(本番の名前: `my-erp-permissions-cache`) | **残さない** | ロールごとの画面権限のキャッシュ。元は D1 から作れるため、戻した後に消して作り直してよい |

### 1-4. 秘密の値(残さない)

**秘密の値は、このバックアップの対象ではありません。** 次の値は、書き出したファイルにも入りません。

| 名前 | 保存場所 | 使う Worker |
|---|---|---|
| `API_KEY` | Secrets Store | Frontend・Backend |
| `SESSION_SECRET` | Secrets Store | Frontend・Backend |
| `SETUP_TOKEN` | Secrets Store | Backend |
| `FRONTEND_URL`・`FRONTEND_BASE_URL` | Worker の Secret(`wrangler secret put`) | Backend |

- 値を、チャット・ログ・Git・バックアップのファイルに書き出さないでください(CLAUDE.md の秘密情報のルール)。
- 復元の時は、**値を作り直して登録します**。作り直し方は [4-7](#4-7-秘密の値を登録し直す) を参照してください。
- `API_KEY` を作り直すと、Frontend と Backend の両方で同じ値に揃える必要があります。
- `SESSION_SECRET` を変えると、今のログインの cookie はすべて使えなくなります(全員が再ログインになります)。

### 1-5. Queues(参考)

監査ログのやり直し用キュー(`my-erp-audit-log-retry`・`my-erp-audit-log-failed`、Staging は末尾 `-staging`)は、中身の message を残す方法はありません。キューは一時的な置き場で、保存期間は24時間です。バックアップの対象から外します。

---

## 2. すぐ戻す(D1 Time Travel)

D1 の Time Travel は、過去の時点に**データベースを丸ごと戻す**機能です。Cloudflare の機能なので、バックアップファイルを作っていなくても使えます。

出典: [D1 Time Travel(Cloudflare ドキュメント)](https://developers.cloudflare.com/d1/reference/time-travel/)

### 2-1. 保存期間

- このアカウントは **Workers Free プラン** です(ユーザー確認 2026-12-04)。Free プランは**過去7日間**まで戻せます(公式ドキュメントの記載)。
- Workers Paid プランは過去30日間まで戻せます(公式ドキュメントの記載)。このアカウントは Free のため、対象外です。
- CLI の `--help` の表示は「過去30日以内」と書かれています。プランによる上限は、公式ドキュメントの記載を優先してください。
- この期間より前の時点には戻せません。そのため、Time Travel だけに頼らず、[0-2](#0-2-定期の保険--書き出しd1kvr2) の定期の書き出しを行ってください。

### 2-2. 戻すときの注意

- **上書きです。** 指定した時点の状態に、データベースの中身が丸ごと置き換わります。戻した時点より後に登録されたデータは、すべて消えます。
- **実行中の処理は中断されます。** 戻している間に実行中の問い合わせ・トランザクションは、キャンセルされ、画面にエラーが出ます。
- **戻した操作も、Time Travel で元に戻せます。** 復元の結果として「戻す前の状態」を指す bookmark が表示されます。取り消したいときは、その bookmark を指定して、もう一度 restore します。
- 戻しても、古い bookmark は消えません。
- 復元の回数の上限(10分間に10回まで、と運用側で聞いている値)は、公式ドキュメントでは確認できませんでした。**要確認**。

### 2-3. 手順

1. 現在の bookmark と、戻したい時点の bookmark を確認します(読み取りだけなので、安全です)。

```bash
cd packages/backend
npx wrangler d1 time-travel info <NAME>                         # 今の状態
npx wrangler d1 time-travel info <NAME> --timestamp=<UNIX秒 または RFC3339>   # 戻したい時点
```

- `--timestamp` には、UNIX 時間(秒)か、RFC3339 形式(例: `2026-12-02T14:00:00Z`)を指定します。
- UNIX 時間は macOS・Linux では `date -d "2026-12-02 14:00 JST" +%s`、Windows では PowerShell の `[DateTimeOffset]` などで作れます。**要確認**(OS ごとの書き方は、実機で確かめてください)。

2. 戻します。実行前に、必ず 2-2 の注意を読んでください。

```bash
npx wrangler d1 time-travel restore <NAME> --timestamp=<UNIX秒 または RFC3339>
# または bookmark を指定する
npx wrangler d1 time-travel restore <NAME> --bookmark=<BOOKMARK>
```

3. 出力された**新しい bookmark を控えます**。戻した操作を取り消すときに使います。

4. 取り消すときは、控えた bookmark を指定して restore します。

```bash
npx wrangler d1 time-travel restore <NAME> --bookmark=<控えた BOOKMARK>
```

5. [5-1](#5-1-件数と整合性の確認) で、件数を確認します。

### 2-4. Staging の場合

- `my-erp-shared-db-staging` を戻すと、`DB_LOG`・`DB_OTP`・`DB_JOURNAL`・`DB_DEALS`・`DB_UI` の5つがまとめて戻ります。
- 戻す前に、その5つの中で、戻すと困るデータ(例: 監査ログ)がないか確認してください。

---

## 3. 書き出す(バックアップ)

定期的に、D1・KV・R2 のコピーを、Cloudflare の外に保存します。Time Travel は保存期間が過ぎると戻せないので、これが別の保険になります。

### 3-1. 保存場所と名前

- 保存先は、Cloudflare の外(社内の NAS、別のクラウドのストレージなど)にしてください。
- Git には入れないでください(データに、ユーザーのパスワードのハッシュなどが入ります)。
- 保存先のアクセス権は、必要な担当者だけに絞ってください。暗号化して保存することを推奨します(提案。決定事項ではありません)。
- 保存先のフォルダは、制限した権限で作ってください。Linux・Mac・Git Bash では `mkdir -m 700 <保存先>` で作ります(自分だけが読み書きできる権限になります)。Windows での書き方は **要確認**。
- 練習や作業のあとで不要になったファイルは、パスを1つずつ指定して削除してください(例: `rm <保存先>/db/<ファイル名>.sql`)。`*` などのワイルドカードは使わないでください。
- ファイル名の形式は次のとおりです。

```text
<環境>/<YYYYMMDD-HHMM>/
  db/<NAME>_<YYYYMMDD-HHMM>.sql
  kv/COMPANY_SETTINGS_<YYYYMMDD-HHMM>.json
  r2/<BUCKET>/...
  manifest_<YYYYMMDD-HHMM>.md
```

- `<環境>` は `production` または `staging` です。
- 時刻は日本時間で書きます。

### 3-2. D1 の書き出し

1つのデータベースごとに、次のコマンドを実行します。

```bash
cd packages/backend
npx wrangler d1 export <NAME> --remote --output=<保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql --compatibility=d1
```

- `--compatibility=d1` は毎回明示します。`--help` には既定の値が出ないため、練習(2026-12-04)でも明示して書き出しました。
- Staging でも `--env` は付けません。データベース名(`my-erp-db-staging` など)を直接指定します。物理データベースは2つなので、`my-erp-db-staging` と `my-erp-shared-db-staging` の2回です。
- 本番は6回です(`my-erp-db` など、1-1 の表の名前)。
- `--remote` を付けないと、ローカルの開発用データベースを書き出します。**必ず `--remote` を付けてください。**
- 書き出しの途中、同じデータベースへの他の問い合わせは**止まります**("A running export will block other database requests")。業務時間外(夜間)に実行してください。
- 書き出しのファイルは SQL の形式です。

書き出しのオプション(`wrangler d1 export --help`で確認)は次のとおりです。

| オプション | 用途 |
|---|---|
| `--table=<テーブル名>` | 1つのテーブルだけ書き出す |
| `--no-data` | 構造(CREATE TABLE)だけ |
| `--no-schema` | データ(INSERT)だけ |
| `--compatibility=d1` | D1 に取り込める形式(**バックアップでは、この形式を使う**。`sqlite3_cli_only` は取り込めない形式です。既定の値は **要確認**) |

- 大きい整数(64 bit)の値は、JavaScript の精度の関係で、読み出すときに値が変わることがあります(公式ドキュメントの注意)。金額など桁の大きい数値は、[5-1](#5-1-件数と整合性の確認) の合計値で確認してください。

### 3-3. KV の書き出し

本番の `COMPANY_SETTINGS` の名前空間は、`--binding` で指定できます。

```bash
cd packages/backend
npx wrangler kv key list --binding=COMPANY_SETTINGS --remote > <保存先>/kv/keys_<YYYYMMDD-HHMM>.json
```

- 一覧に出たキーの値を、1つずつ取り出します。

```bash
npx wrangler kv key get "<キー名>" --binding=COMPANY_SETTINGS --remote
```

- キーが多い場合は、`wrangler kv bulk get <ファイル>` (open beta)を使えます。入力ファイルの形式と、出力の形式は **要確認**(`npx wrangler kv bulk get --help` で確認してください)。
- Staging は `--env staging` を付けます。
- 値を画面に出すと秘密が見えることがあります。`COMPANY_SETTINGS` は秘密の値は入らない想定ですが、**要確認**。ファイルに直接保存してください(`> ファイル` でリダイレクトする)。
- `KV_PERMISSIONS` は書き出しません(1-3 を参照)。

### 3-4. R2 のコピー(rclone)

- SYSTEM_BUCKET 以外の R2 バケットをコピーする手順(rclone)は、[付録 A の A-1](#a-1-取り出す3-4-から移動) にまとめています。必要なときに参照してください。

### 3-5. 件数の記録(マニフェスト)

書き出しの時に、マニフェスト(記録の1ファイル)を作ります。書き出した内容が正しいかを後で確かめる基準になります。

- 記録する内容: 日時、環境、データベース名、テーブルごとの件数、KV のキー数、R2 のバケットごとのファイル数、使った wrangler のバージョン。
- 件数は次の読み取り専用のクエリで取ります。

```bash
# 1. テーブル名の一覧
npx wrangler d1 execute <NAME> --remote --command "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name;"

# 2. 1で出たテーブルの件数を、5テーブルずつのクエリで取る(例)
npx wrangler d1 execute <NAME> --remote --command "SELECT 'users' AS tbl, COUNT(*) AS cnt FROM users UNION ALL SELECT 'partners', COUNT(*) FROM partners UNION ALL SELECT 'units', COUNT(*) FROM units UNION ALL SELECT 'items', COUNT(*) FROM items UNION ALL SELECT 'roles', COUNT(*) FROM roles;"
```

- 1つのクエリに、テーブルを全部並べてはいけません。`UNION ALL` が多すぎると、「too many terms in compound SELECT」(code 7500)で失敗します。練習(2026-12-04)では、103テーブルの一括も、20テーブルずつも失敗したため、**5テーブルずつ**にしました。
- 練習では、1つのデータベースの件数を取るのに約40秒かかりました。
- マニフェストは、Markdown でも JSON でも構いません。Git には入れないでください。

---

## 4. 戻す(復元)

**復元は、すでに使っているデータベースを上書きしません。新しい空のデータベースを作って、そこへ取り込みます。** 取り込みがうまくいってから、バインディングを切り替えます。

> **注意: 新しいデータベースを作る・バインディングを切り替える作業は、Cloudflare の設定の変更です。** `wrangler.jsonc.example` と Terraform の定義を変えることになるため、実行前にユーザーの承認が必要です(CLAUDE.md の「Cloudflare 設定は変更禁止」)。

出典: [D1 のインポート・エクスポート(Cloudflare ドキュメント)](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

### 4-1. 新しい空のデータベースを作る

- **Terraform で作る場合(推奨)**: `infra/terraform/modules/cloudflare-resources/variables.tf` の `d1_groups` に、新しいグループを追加し、`terraform plan` → `apply` で作ります(手順は [infra/README.md](../../infra/README.md) の「リソースを追加・変更するとき」)。
- **wrangler で作る場合**: Terraform の管理外になるので、後で管理下に入れる必要があります。

```bash
cd packages/backend
npx wrangler d1 create <新しい NAME> --update-config=false </dev/null
```

- `--update-config=false` を付けます。付けないと、wrangler が `wrangler.jsonc` に書き込もうとします(`wrangler.jsonc` は Git 管理外の生成物で、[CLAUDE.md](../../CLAUDE.md) 3 節のとおり、手で直接書き換えません)。練習(2026-12-04)でも、この形で作りました。
- `</dev/null` は、wrangler が入力を待たないようにするためです(Git Bash / Linux / Mac の書き方)。PowerShell での書き方は **要確認**。
- 作成後、`wrangler d1 info <新しい NAME>` で状態を確認します。

### 4-2. 取り込む

1. 書き出したファイルを、並べ直します(下の 4-2a)。元のファイルは残したまま、別名のファイルを作ります。

```bash
# リポジトリのルートから
node infra/scripts/d1-reorder-export.mjs <保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql <保存先>/db/<NAME>_<YYYYMMDD-HHMM>_reordered.sql
```

2. 新しいデータベースへ、並べ直したファイルを取り込みます。

```bash
cd packages/backend
npx wrangler d1 execute <新しい NAME> --remote --file=<保存先>/db/<NAME>_<YYYYMMDD-HHMM>_reordered.sql -y
```

- 並べ直さないファイルは、取り込めません(練習では「no such table: main.roles」で失敗しました。書き出しはテーブルの名前の順のため、子テーブルの INSERT が親テーブルより先に来ます)。
- 途中で失敗したら、原因を直してから、**空のデータベースを作り直して**、最初からやり直します。
- 取り込み後、`sqlite_schema` で、テーブルが入ったことを確認します。

```bash
npx wrangler d1 execute <新しい NAME> --remote --command "SELECT COUNT(*) FROM sqlite_schema WHERE type='table';"
```

#### 4-2a. 取り込む前の SQL の並べ直し(スクリプト)

書き出した SQL は、手で直さず、`infra/scripts/d1-reorder-export.mjs` で並べ直します。

```bash
# リポジトリのルートから(入力・出力の順)
node infra/scripts/d1-reorder-export.mjs <入力.sql> <出力.sql>
```

- スクリプトは、次の順番で文を並べ直して、出力ファイルの先頭に `PRAGMA foreign_keys = OFF;` を書きます。
  1. 書き出しの中の `PRAGMA`(`defer_foreign_keys` など)
  2. `CREATE TABLE`
  3. `INSERT`
  4. `sqlite_sequence` の `DELETE` と `INSERT`(対で、元の順番のまま)
  5. `CREATE INDEX`・`CREATE TRIGGER`・`CREATE VIEW`
  6. そのほか(元の順番のまま)
- なぜ `foreign_keys = OFF` も必要か: 練習では、並べ直した後でも `defer_foreign_keys` だけでは、コミットの時に「FOREIGN KEY constraint failed」で失敗しました。`foreign_keys = OFF` を先頭に書くと取り込めました。
- 入力のファイルは変えません。出力先が既にあるときは、上書きせずに止まります。
- 画面に出るのは件数だけです(入力・出力の文の数。一致しない場合は、出力のファイルを作らずに止まります)。文の中身(データ)は表示しません。
- 練習の書き出しには、`BEGIN TRANSACTION;`・`COMMIT;`・`CREATE TABLE _cf_KV` は含まれていませんでした。スクリプトは、これらを削除しません。もし含まれていて取り込みが失敗したら、手で取り除くか、スクリプトを直す必要があります(相談してください)。
- 1文のサイズ: 「Statement too long」が出たら、大きい `INSERT` を行数で分割します。1つの値が 100,000 バイトを超える場合は、分割では解決しません。その場合は、バインドパラメータを使う取り込みスクリプトを別途作ります(**要確認**)。
- 取り込むファイルの上限は 5 GiB です(公式ドキュメント)。上限を超える場合は、ファイルを分けてください。
- MySQL・PostgreSQL の形式の SQL は、このスクリプトでは直せず、そのままは取り込めません(付録 B)。
- 本番の `DB` は、既定の書き出し(`--compatibility=d1`)で作ったファイルを使います。

### 4-3. migration の記録(d1_migrations)の扱い

- 書き出した SQL には、**テーブルの構造(CREATE TABLE)と中身(INSERT)の両方**が入っています。`d1_migrations` の記録も含まれます。
- そのため、**取り込んだ後で `wrangler d1 migrations apply` を実行しないでください**。同じテーブルを二重に作ろうとして失敗します。
- 取り込んだ後、`SELECT * FROM d1_migrations;` で、適用済みの migration の一覧が元と同じかを確認します。
- 書き出し時点より後の migration が、リポジトリに増えている場合は、取り込んだ後に `wrangler d1 migrations list <NAME> --remote` で未適用を確認し、必要なら `apply` します(**要確認**: 書き出し時点のコードに戻して確認することを推奨)。
- **Staging の `my-erp-shared-db-staging`(確認済み。2026-12-04 の練習)**:
  - 5つのバインディング(`DB_LOG`・`DB_OTP`・`DB_JOURNAL`・`DB_DEALS`・`DB_UI`)は、それぞれ別の `migrations_dir` を持ちます。ただし `d1_migrations` は、1つの物理データベースに1テーブルだけあり、5つで共有されています。
  - 記録の内訳は、`DB_LOG` 5行・`DB_OTP` 3行・`DB_JOURNAL` 3行・`DB_DEALS` 1行・`DB_UI` 1行で、合計 13 行です。
  - 取り込みでは、行はそのまま戻ります(並べ替えや追加はしていません)。元と同じ 13 行で、名前の順も一致しました。最後の行は `0002_wonderful_jack_murdock.sql` です。
  - 各名前は、5つの `packages/backend/drizzle/<log・otp・journal・deals・ui>/` のどれか1つのファイル名と一致しました。
  - 確認の方法: リポジトリのルートで、各フォルダのファイル名を一覧し、データベースの記録と比べます。

    ```bash
    ls packages/backend/drizzle/log/*.sql packages/backend/drizzle/otp/*.sql packages/backend/drizzle/journal/*.sql packages/backend/drizzle/deals/*.sql packages/backend/drizzle/ui/*.sql
    cd packages/backend
    npx wrangler d1 execute <NAME> --remote --json --command "SELECT name FROM d1_migrations ORDER BY id;"
    ```

  - 取り込んだ後に `wrangler d1 migrations apply` を実行しないでください(共有 DB でも同じです)。

### 4-4. バインディングを切り替える

新しいデータベースを、アプリが使うようにします。

1. Terraform の出力を確認します(実 ID は、画面に貼らないでください)。
2. `node infra/scripts/sync-wrangler.mjs --write` で `wrangler.jsonc` を作り直します(ID は Terraform の出力から埋め込まれます)。
3. Backend を、[release.md](release.md) の 3-3・4(本番は 4)の順で再デプロイします。
   - Backend(`npx wrangler deploy`)→ Frontend(`npm run build` → `npx wrangler deploy`)の順です。
4. 切り替えの前に、アプリを止めるか、利用者に連絡します(メンテナンスの仕組みは本書には無い。**要確認**)。

### 4-5. KV の復元

```bash
cd packages/backend
npx wrangler kv bulk put <ファイル> --binding=COMPANY_SETTINGS --remote
```

- 入力ファイルの形式(JSON の配列か、キーと値の組か)は、`npx wrangler kv bulk put --help` で確認してください(**要確認**)。
- 復元する名前空間が新しい場合は、先に `wrangler kv namespace create` か Terraform で作ります。
- `KV_PERMISSIONS` は、作り直して空のままにします。Backend が必要な時に作り直します(キャッシュのため)。

### 4-6. R2 の復元

- R2 のバケットを書き戻す手順(rclone)は、[付録 A の A-2](#a-2-書き戻す4-6-から移動) にまとめています。

### 4-7. 秘密の値を登録し直す

- Secrets Store(`API_KEY`・`SESSION_SECRET`・`SETUP_TOKEN`)の登録の仕方は、[README の5-3](../../README.md)と[6-3](../../README.md)を参照してください。
- 値の一覧は、値を表示しないで名前だけ確認します。

```bash
npx wrangler secrets-store secret list <STORE_ID> --remote     # 名前の一覧
```

- Worker の Secret(`FRONTEND_URL`・`FRONTEND_BASE_URL`)は、`npx wrangler secret put <名前>`(Staging は `--env staging`)で登録し直します。
- 値はチャットに貼らず、端末の入力で登録してください。

### 4-8. 確認(検証)

- [5-1](#5-1-件数と整合性の確認)・[5-2](#5-2-画面での確認) を、戻したあとに必ず行います。

### 4-9. 停止時間の目安

- 書き出し: 実行中は、そのデータベースへの問い合わせが止まります。停止時間は、データ量で変わります。
  - Staging は**計測済み**です(2026-12-04)。`my-erp-db-staging` の書き出し(約 0.9 MB・103 テーブル)は **約6秒** でした。
  - 本番のデータ量では未計測です。本番の見積もりは **要確認**(本番の作業の前に、データ量を見て判断してください)。
- 取り込み: 空のデータベースに取り込むので、利用者への影響はありません。切り替えの時だけ、影響があります。練習の取り込みは約6秒でした(Staging・約 0.9 MB)。
- Time Travel: 戻している間、実行中の処理は中断されます。

---

## 5. 戻した後の確認

### 5-1. 件数と整合性の確認

1. 件数: [3-5](#3-5-件数の記録マニフェスト) と同じ方法(5テーブルずつのクエリ)で、戻した後のデータベースの件数を取り、マニフェストの値と比べます。
2. 整合性: 次のクエリで、結果が `ok` であることを確認します(読み取りだけです)。

```bash
npx wrangler d1 execute <NAME> --remote --command "PRAGMA quick_check;"
```

- `PRAGMA integrity_check;` は使えません。D1 のリモートでは「not authorized: SQLITE_AUTH」で拒否されました(2026-12-04 の練習)。`quick_check` は、SQLite の仕様では `integrity_check` より軽い検査です。練習では `ok` でした。

3. 外部キー: 次のクエリで、結果が 0 行であることを確認します。

```bash
npx wrangler d1 execute <NAME> --remote --command "PRAGMA foreign_key_check;"
```

4. migration の記録: `SELECT * FROM d1_migrations;` の行数と最後の行を、戻す前の記録と比べます([4-3](#4-3-migration-の記録d1_migrationsの扱い))。練習では、両方とも 115 行・最後は `0114_next_onslaught.sql` で一致しました。
5. 合計値: 売上・請求などの合計を、戻す前の記録と比べます(担当者が決めた項目)。

### 5-2. 画面での確認

- ログインできる
- 業務データ(伝票・マスタ)が見える
- 帳票の PDF が出る(R2 の `SYSTEM_BUCKET` の確認)
- 監査ログが見える(`DB_LOG`)
- 画面を、スマートフォンの幅でも確認する(README の「画面幅別の表示確認」)

---

## 6. 練習(Staging で行う手順)

> **この練習は、ユーザーの承認が必要です。** 新しいデータベースの作成と削除は、Cloudflare の設定の変更で、削除は取り消せないためです。承認を得てから実行してください。

練習の前に、wrangler が Terraform 用のトークンを使わないように、`CLOUDFLARE_API_TOKEN` を外します([release.md](release.md) の手順と同じ)。練習では `env -u CLOUDFLARE_API_TOKEN npx wrangler ...` の形で実行しました。

1. 作成の前に、データベースの数を、名前だけで確認する。Free プランの上限は10個です。出力には ID も含まれるため、`jq` で名前だけを出します。生の出力は貼らないでください。

    ```bash
    npx wrangler d1 list --json | jq -r '.[].name'
    ```

2. Staging の `my-erp-db-staging` を書き出す(`--remote --compatibility=d1`。[3-2](#3-2-d1-の書き出し))。
3. 書き出した SQL を並べ直す(`node infra/scripts/d1-reorder-export.mjs <入力> <出力>`。[4-2a](#4-2a-取り込む前の-sql-の並べ直しスクリプト))。
4. 一時的な空のデータベースを作る(例: `my-erp-rehearsal-<YYYYMMDD>`。`npx wrangler d1 create <一時的な NAME> --update-config=false </dev/null`。[4-1](#4-1-新しい空のデータベースを作る))。無料プランのデータベース数の上限(1アカウント10個)に注意してください。練習の前は2個でした。
5. 並べ直したファイルを、一時的なデータベースへ取り込む(`npx wrangler d1 execute <一時的な NAME> --remote --file=<並べ直したファイル> -y`)。
6. [5-1](#5-1-件数と整合性の確認) で、件数(5テーブルずつのクエリ)・`PRAGMA quick_check;`・`PRAGMA foreign_key_check;`・`d1_migrations` を確認する。
7. 時間と問題点を記録する(次回の本番の作業の見積もりに使う)。
8. 一時的なデータベースを削除する(`npx wrangler d1 delete <一時的な NAME> -y`)。**削除は取り消せません。承認の後に実行してください。**
9. 削除の後、手順 1 と同じ方法で、データベースの名前を確認する。一時的なデータベースが残っていないことを確かめます。
10. 練習の結果を、バグ票や作業の記録に残す(`docs/manual/bug-list.md` の対応の記録)。

### 6-1. 2026-12-04 の練習の結果(Staging)

- 対象: `my-erp-db-staging`(Staging の業務 DB)。wrangler 4.169.0。
- 結果: 書き出しから取り込み・確認まで成功しました。一時的なデータベースは削除しました。書き出したファイルも、練習の後に削除しました(ユーザーの判断)。

| 手順 | 結果 | 時間 |
|---|---|---|
| 書き出し(`--remote --compatibility=d1`) | 成功。103 テーブル・2,919 行・約 0.9 MB | 約6秒 |
| 並べ直さないで取り込む | 失敗: `no such table: main.roles` | - |
| 並べ直して取り込む(`defer_foreign_keys` だけ) | 失敗: コミットで `FOREIGN KEY constraint failed` | - |
| 並べ直して、先頭に `PRAGMA foreign_keys = OFF;` を付けて取り込む | 成功 | 約6秒 |
| `PRAGMA foreign_key_check;` | 0 行 | - |
| 件数(5テーブルずつ) | 成功。1つのデータベースで約40秒 | 約40秒 |
| 件数(一括の `UNION ALL`。103 テーブル、20 テーブルずつ) | 失敗: `too many terms in compound SELECT`(code 7500) | - |
| `PRAGMA integrity_check;` | 拒否: `not authorized: SQLITE_AUTH` | - |
| `PRAGMA quick_check;` | `ok` | - |
| `d1_migrations` | 115 行で一致。最後は `0114_next_onslaught.sql` | - |

見つかった問題と、直し方:

1. **取り込みの順番**: 書き出しはテーブルの名前の順のため、子テーブルの INSERT が親の CREATE TABLE より先に来ます。→ `infra/scripts/d1-reorder-export.mjs` で、CREATE TABLE・INSERT の順に並べ直します。
2. **外部キーのエラー**: 並べ直した後も、`defer_foreign_keys` だけではコミットで失敗しました。→ 先頭に `PRAGMA foreign_keys = OFF;` を書きます(スクリプトが付けます)。
3. **wrangler が wrangler.jsonc を書き換えようとする**: `d1 create` の確認で、設定ファイルへの書き込みが出ます。→ `--update-config=false </dev/null` で作ります。
4. **件数のクエリが長すぎる**: `UNION ALL` で全テーブルを並べると、「too many terms in compound SELECT」で失敗します。→ 5テーブルずつのクエリにします(3-5)。
5. **`integrity_check` が使えない**: D1 のリモートでは拒否されます。→ `quick_check` を使います(5-1)。
6. **`--compatibility` の既定の値が分からない**: `--help` に出ません。→ 毎回明示します(3-2)。

**共有 DB(`my-erp-shared-db-staging`)の練習(2026-12-04 実施)**

- 対象: `my-erp-shared-db-staging`(5つのバインディング: `DB_LOG`・`DB_OTP`・`DB_JOURNAL`・`DB_DEALS`・`DB_UI`)。
- 結果: 書き出しから取り込み・確認まで、1回目で成功しました。修正は不要でした。一時的なデータベースと、書き出したファイルを削除しました。削除の後、データベースの名前を確認し、残ったのは `my-erp-db-staging` と `my-erp-shared-db-staging` の2つでした。

| 手順 | 結果 | 時間 |
|---|---|---|
| 書き出し(`--remote --compatibility=d1`) | 成功。約 4.5 MB | 約6秒 |
| 並べ直し(`d1-reorder-export.mjs`) | 成功。8,045 文(`PRAGMA` 1・`CREATE TABLE` 16・`INSERT` 8,009・`sqlite_sequence` 2・`CREATE INDEX`・`TRIGGER`・`VIEW` 17・そのほか 0) | - |
| 一時的な DB を作り、取り込む(`--update-config=false`) | 成功(1回目。修正なし) | 約6秒 |
| 件数の比較(16 テーブル) | 名前は両側で一致。件数は両側で一致し、合計 8,009 行 | 約15秒(両方の DB) |
| `PRAGMA quick_check;` | `ok` | - |
| `PRAGMA foreign_key_check;` | 0 行 | - |
| `d1_migrations` | 両側 13 行。名前の順も一致。最後は `0002_wonderful_jack_murdock.sql` | - |

- 件数の比較は、5テーブルずつのクエリです。`_cf_KV` は両側にありますが、件数のクエリは `_cf_%` で除外しているため、比較の対象外です(意図どおり)。
- `d1_migrations` は、5つのバインディングで共有する1テーブルです。内訳と確認の方法は [4-3](#4-3-migration-の記録d1_migrationsの扱い) を参照してください。

---

## 7. 要確認の一覧

| 項目 | 状態 |
|---|---|
| Time Travel の保存期間(プランごと) | アカウントは Free プラン(2026-12-04 確認)。公式ドキュメントの記載は Free 7日・Paid 30日。CLI の表示は 30 日(Paid 側の 30 日は未確認) |
| Time Travel の復元の回数の上限(10分に10回) | 公式ドキュメントでは確認できなかった |
| 書き出しの既定の形式(`--compatibility`) | 要確認 |
| KV の `bulk get` / `bulk put` の入出力の形式 | 要確認 |
| rclone の R2 向け設定 | 公式の設定項目を確かめていない |
| Staging の共有 DB(`my-erp-shared-db-staging`)の練習 | 2026-12-04 実施(6-1。書き出し・並べ直し・取り込み・確認まで成功) |
| Staging の `d1_migrations` の扱い(5つのバインディング) | 確認済み(2026-12-04。共有 DB は1テーブルを5つのバインディングで共有。13 行で一致。4-3) |
| `wrangler d1 create` の `</dev/null` の PowerShell での書き方 | 未確認(Git Bash / Linux / Mac では練習で使用) |
| JSON 型の列の有無 | `mode: "json"` は見つからなかった。テキストの JSON 列は未確認 |
| 停止時間の見積もり | Staging は計測済み(書き出し 約 0.9 MB・約6秒)。本番は未計測 |
| メンテナンス表示の仕組み | 本書の作成時点で、無いことを確認していない |
| pgloader の具体的な指定 | 未確認 |

---

## 付録 A. R2 の添付ファイルのコピー(rclone)

SYSTEM_BUCKET 以外の R2 バケットを、rclone で取り出し・書き戻す手順です。3-4 と 4-6 から移しました。

### A-1. 取り出す(3-4 から移動)

R2 は、S3 互換の API で、ファイルを取り出します。rclone を使う例です。

**rclone は、このリポジトリでは使っていません。** 本書の手順は一般的な使い方の例です。**要確認**(rclone の公式ドキュメントで、R2 の設定項目を確かめてください)。

1. R2 の API トークンを作ります。Cloudflare ダッシュボード → R2 → Manage API tokens で、対象のバケットに**読み取り**の権限だけを付けて作ります。
   - 作ったトークンの値(Access Key ID・Secret Access Key)は、パスワードマネージャーなど安全な場所に保存します。リポジトリに書かないでください。
2. rclone の設定ファイル(例)です。値はプレースホルダーのままにして、実際の値は自分の端末の設定ファイルだけに書いてください。

```ini
[r2]
type = s3
provider = Cloudflare
access_key_id = <ACCESS_KEY_ID>
secret_access_key = <SECRET_ACCESS_KEY>
endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com
acl = private
```

3. バケットごとにコピーします。

```bash
rclone copy r2:<BUCKET> <保存先>/r2/<BUCKET> --transfers=4
```

- 15個のバケットを、順番にコピーします。Staging はバケット名の末尾に `-staging` が付きます。
- コピー後に、件数とサイズを確認します(`rclone size r2:<BUCKET>` などは **要確認**)。

### A-2. 書き戻す(4-6 から移動)

```bash
rclone copy <保存先>/r2/<BUCKET> r2:<BUCKET> --transfers=4
```

- 書き戻す先のバケットが無い場合は、Terraform で作るか、`npx wrangler r2 bucket create <BUCKET>` で作ります。
- 旧バケット(`QUATES_BUCKET`・`SYSTEM_BUCKET`)のフォールバック読み取りがあるため、新旧どちらにファイルがあるかを、戻す前に確認してください。

---

## 付録 B. 他のクラウドや別のデータベースへ移す場合

(6 から移動)

書き出した SQL は、SQLite の形式です。

- **SQLite・libSQL(Turso など)**: SQL を、そのまま取り込める可能性が高いです。ただし、Cloudflare 固有の `_cf_KV` などを削除する必要があります。**要確認**。
- **PostgreSQL・MySQL**: 文法が違うため、そのままは取り込めません。次の型の違いを変換します。

| 項目 | 本システムの定義 | 注意点 |
|---|---|---|
| 日時 | `integer` + `mode: "timestamp"`(**秒**) | 116 か所。`timestamp_ms`(ミリ秒)は 0 か所 |
| 真偽値 | `integer` + `mode: "boolean"`(0 / 1) | 19 か所。移行先では boolean に変換する |
| JSON | `mode: "json"` の列は見つからなかった | 要確認(テキストの JSON が無いかを、移行前に確認) |

- 日時は、**秒**で保存されています。PostgreSQL では、`to_timestamp(秒)` などで変換します。ミリ秒として読むと、日付が大きくずれます。
- 真偽値は、0 と 1 の整数です。移行先では、`true` と `false` に変換します。

**変換の進め方(案)**

1. 書き出した SQL を、ローカルの SQLite ファイルに取り込み、中身を確かめます。

```bash
sqlite3 <作業フォルダ>/local.db < <保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql
```

2. ローカルの SQLite から、移行先へ、ツールで移します。例として **pgloader**(SQLite から PostgreSQL へ移せるツール)があります。型の変換の指定は、pgloader の公式ドキュメントで確認してください(**要確認**。本書では具体的なオプションを書いていません)。

- 移す前に、移行先のテーブルの型を決めて、[5-1](#5-1-件数と整合性の確認) の件数で確かめてください。
