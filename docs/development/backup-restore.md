# バックアップと復元の手順(runbook)

D1(データベース)・R2(ファイル)・KV(設定)を、どう残し、どう戻すかの手順書です。
自動化はしていません。作業はすべて、手元の端末から `wrangler` などのコマンドで行います。

- 確認した wrangler のバージョン: `packages/backend` の `wrangler` 4.169.0(`--help` で確認)
- 確認日: 2026-12-03
- 本書のコマンドは、データベース名・バケット名・ID をプレースホルダーで書いています。実際の ID は書かないでください。
- `<NAME>` は D1 のデータベース名、`<BUCKET>` は R2 のバケット名、`<ACCOUNT_ID>` はアカウント ID です。
- Staging の場合は `--env staging` を付けます。本番は付けません(README の2章の表を参照)。
- 本書の中で **要確認** と書いた箇所は、公式ドキュメントまたは実機で確かめていない内容です。実行する前に確認してください。

関連: [変更を反映する流れ](release.md)・[全体設計](../architecture/overview.md)・[インフラ(Terraform)](../../infra/README.md)・[README の8章(ロールバック)](../../README.md#8-問題が起きたときロールバック)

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

D1 には `d1_migrations` というテーブル(適用済みの migration の記録)があります。書き出しや復元の対象に含まれます。詳しくは [4-3](#4-3-migration-の記録-d1_migrations-の扱い) を参照してください。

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

- Workers Free プランは**過去7日間**、Workers Paid プランは**過去30日間**まで戻せます(公式ドキュメントの記載)。
- CLI の `--help` の表示は「過去30日以内」と書かれています。プランによる上限は、公式ドキュメントの記載を優先してください。
- この期間より前の時点には戻せません。
- 現在のプランは、ダッシュボードで確認してください。**要確認**(本書の作成時点で、Cloudflare アカウントのプランは確認していません)。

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
npx wrangler d1 export <NAME> --remote --output=<保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql
```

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

### 3-5. 件数の記録(マニフェスト)

書き出しの時に、マニフェスト(記録の1ファイル)を作ります。書き出した内容が正しいかを後で確かめる基準になります。

- 記録する内容: 日時、環境、データベース名、テーブルごとの件数、KV のキー数、R2 のバケットごとのファイル数、使った wrangler のバージョン。
- 件数は次の読み取り専用のクエリで取ります。

```bash
# 1. テーブル名の一覧
npx wrangler d1 execute <NAME> --remote --command "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name;"

# 2. 1で出たテーブルごとに件数を並べたクエリを作って実行する(例)
npx wrangler d1 execute <NAME> --remote --command "SELECT 'users' AS tbl, COUNT(*) AS cnt FROM users UNION ALL SELECT 'partners', COUNT(*) FROM partners;"
```

- テーブルが多い(本番の `DB` は多数あります)ので、2 は、テーブル名を並べたクエリを一度作って実行してください。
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
npx wrangler d1 create <新しい NAME>
```

- 作成後、`wrangler d1 info <新しい NAME>` で状態を確認します。

### 4-2. 取り込む

1. 書き出したファイルを、取り込める形に整えます(下の 4-2a)。
2. 新しいデータベースへ、取り込みます。

```bash
cd packages/backend
npx wrangler d1 execute <新しい NAME> --remote --file=<保存先>/db/<NAME>_<YYYYMMDD-HHMM>.sql
```

- 取り込みは、テーブルの順番に従って行われます。途中で失敗したら、原因を直してから、**空のデータベースを作り直して**、最初からやり直します。
- 取り込むファイルの上限は 5 GiB です(公式ドキュメント)。上限を超える場合は、ファイルを分けてください。
- 取り込み後、`sqlite_schema` で、テーブルが入ったことを確認します。

```bash
npx wrangler d1 execute <新しい NAME> --remote --command "SELECT COUNT(*) FROM sqlite_schema WHERE type='table';"
```

#### 4-2a. 取り込む前の SQL の整え方

公式ドキュメントに従って、次を確認・修正します。

| 項目 | 内容 |
|---|---|
| `BEGIN TRANSACTION;` と `COMMIT;` | 削除する("cannot start a transaction within a transaction" のエラーになるため) |
| `CREATE TABLE _cf_KV` | ある場合は削除する(予約されたテーブル) |
| 外部キーの確認 | ファイルの先頭に `PRAGMA defer_foreign_keys = true;` を書く(テーブルの取り込み順で、一時的に外部キーの違反が起きても取り込めるようにする) |
| 1文のサイズ | 「Statement too long」が出たら、大きい `INSERT` を行数で分割する。1つの値が 100,000 バイトを超える場合は、分割では解決しない。その場合は、バインドパラメータを使う取り込みスクリプトを別途作る(**要確認**) |
| 他の DB 形式 | MySQL・PostgreSQL の形式の SQL は、そのままは取り込めない |

- 整えたファイルは、元のファイルとは別名で保存してください(元の書き出しは、そのまま残します)。
- 本番の `DB` は、既定の書き出し(`--compatibility=d1`)で作ったファイルを使います。

### 4-3. migration の記録(d1_migrations)の扱い

- 書き出した SQL には、**テーブルの構造(CREATE TABLE)と中身(INSERT)の両方**が入っています。`d1_migrations` の記録も含まれます。
- そのため、**取り込んだ後で `wrangler d1 migrations apply` を実行しないでください**。同じテーブルを二重に作ろうとして失敗します。
- 取り込んだ後、`SELECT * FROM d1_migrations;` で、適用済みの migration の一覧が元と同じかを確認します。
- 書き出し時点より後の migration が、リポジトリに増えている場合は、取り込んだ後に `wrangler d1 migrations list <NAME> --remote` で未適用を確認し、必要なら `apply` します(**要確認**: 書き出し時点のコードに戻して確認することを推奨)。
- **Staging の `my-erp-shared-db-staging`**: 5つのバインディングが、それぞれ別の `migrations_dir` を持ちます。`d1_migrations` のテーブルは1つの物理データベースで共有されます。5つの migration の記録が、取り込み後も正しく残っているかを確認してください(**要確認**: 5つのバインディングの記録の扱いは、実機で確かめてください)。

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

```bash
rclone copy <保存先>/r2/<BUCKET> r2:<BUCKET> --transfers=4
```

- 書き戻す先のバケットが無い場合は、Terraform で作るか、`npx wrangler r2 bucket create <BUCKET>` で作ります。
- 旧バケット(`QUATES_BUCKET`・`SYSTEM_BUCKET`)のフォールバック読み取りがあるため、新旧どちらにファイルがあるかを、戻す前に確認してください。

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

- 書き出し: 実行中は、そのデータベースへの問い合わせが止まります。データ量によって時間が変わるため、**本書では時間を見積もっていません**(要確認。Staging で練習して、時間を記録してください)。
- 取り込み: 空のデータベースに取り込むので、利用者への影響はありません。切り替えの時だけ、影響があります。
- Time Travel: 戻している間、実行中の処理は中断されます。

---

## 5. 戻した後の確認

### 5-1. 件数と整合性の確認

1. 件数: [3-5](#3-5-件数の記録マニフェスト) と同じクエリを、戻した後のデータベースに実行し、マニフェストの値と比べます。
2. 整合性: 次のクエリで、結果が `ok` であることを確認します(読み取りだけです)。

```bash
npx wrangler d1 execute <NAME> --remote --command "PRAGMA integrity_check;"
```

3. 合計値: 売上・請求などの合計を、戻す前の記録と比べます(担当者が決めた項目)。

### 5-2. 画面での確認

- ログインできる
- 業務データ(伝票・マスタ)が見える
- 帳票の PDF が出る(R2 の `SYSTEM_BUCKET` の確認)
- 監査ログが見える(`DB_LOG`)
- 画面を、スマートフォンの幅でも確認する(README の「画面幅別の表示確認」)

---

## 6. 他のクラウドや別のデータベースへ移す場合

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

---

## 7. 練習(Staging で行う手順)

> **この練習は、ユーザーの承認が必要です。** 新しいデータベースの作成と削除は、Cloudflare の設定の変更で、削除は取り消せないためです。承認を得てから実行してください。

1. Staging の `my-erp-db-staging` を書き出す。
2. 一時的な空のデータベースを作る(例: `my-erp-rehearsal-<YYYYMMDD>`)。無料プランのデータベース数の上限(1アカウント10個)に注意してください。
3. 書き出したファイルを、一時的なデータベースへ取り込む。
4. [5-1](#5-1-件数と整合性の確認) で、件数と `PRAGMA integrity_check` を確認する。
5. 取り込みの時間と、問題点を記録する(次回の本番の作業の見積もりに使う)。
6. 一時的なデータベースを削除する(`npx wrangler d1 delete <一時的な NAME>`)。**削除は取り消せません。承認の後に実行してください。**
7. 練習の結果を、バグ票や作業の記録に残す(`docs/manual/bug-list.md` の対応の記録)。

---

## 8. 要確認の一覧

| 項目 | 状態 |
|---|---|
| Time Travel の保存期間(プランごと) | 公式ドキュメントの記載は Free 7日・Paid 30日。CLI の表示は 30 日 |
| Time Travel の復元の回数の上限(10分に10回) | 公式ドキュメントでは確認できなかった |
| 書き出しの既定の形式(`--compatibility`) | 要確認 |
| KV の `bulk get` / `bulk put` の入出力の形式 | 要確認 |
| rclone の R2 向け設定 | 公式の設定項目を確かめていない |
| Staging の `d1_migrations` の扱い(5つのバインディング) | 実機で確認していない |
| JSON 型の列の有無 | `mode: "json"` は見つからなかった。テキストの JSON 列は未確認 |
| 停止時間の見積もり | 未計測 |
| メンテナンス表示の仕組み | 本書の作成時点で、無いことを確認していない |
| pgloader の具体的な指定 | 未確認 |
