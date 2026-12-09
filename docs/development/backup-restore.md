# バックアップと復元の手順

D1(データベース)・KV(設定)・R2(ファイル)を取っておき、必要なときに戻す手順です。
作業はすべて、手元の端末から `wrangler` などのコマンドで行います。

- 作業ディレクトリは、特に指定がなければ `packages/backend` です。
- Staging は `--env staging` を付けます。本番は付けません([README の2章の表](../../README.md#staging-と本番の指定方法コマンドごと))。
  ただし D1 の書き出し・Time Travel は `--env` を付けず、データベース名を指定します。
- 秘密の値(API_KEY など)は、バックアップの対象ではありません([1-4](#1-4-対象にしないもの))。
- 実際の ID・トークン・秘密の値は、この文書にも、チャットにも、Git にも書かないでください。
- データベースの新規作成・バインディングの切り替えは、Cloudflare の設定の変更です。**実行前に承認を得てください。**

---

## 1. 対象

### 1-1. D1(データベース)

| バインディング | 本番のデータベース名 | 内容 |
|---|---|---|
| `DB` | `my-erp-db` | 業務データ(マスタ・伝票・在庫・承認・ユーザーなど) |
| `DB_LOG` | `my-erp-log-db` | 監査ログ |
| `DB_OTP` | `my-erp-otp-db` | 取引先向けダウンロードの OTP |
| `DB_JOURNAL` | `my-erp-journal-db` | 仕訳データ |
| `DB_DEALS` | `my-erp-deals-db` | 商談 |
| `DB_UI` | `my-erp-ui-db` | お知らせ・画面説明・ユーザーの表示設定 |

- 本番は、6つの別々のデータベースです。1つずつ書き出し、1つずつ戻せます。
- Staging は2つの物理データベースです。`my-erp-db-staging`(`DB`)と `my-erp-shared-db-staging`(残りの5つのバインディングを1つで持つ)です。
  共有の方を戻すと、5つのバインディングが同時に戻ります。監査ログだけ・OTP だけを戻すことはできません。
- 各データベースには `d1_migrations`(適用済みの migration の記録)もあり、書き出し・復元に含まれます。

### 1-2. KV(設定)

- `COMPANY_SETTINGS`(本番の名前: `my-erp-company-settings`): **対象**。`config` キーの JSON 1つを取ります(会社・システム設定)。
- `KV_PERMISSIONS`: **対象外**。画面権限のキャッシュで、D1 から作り直せます。

### 1-3. R2(ファイル)

R2 のバケットは **16個** です。Staging は、名前の末尾に `-staging` が付きます。

- `system`(`SYSTEM_BUCKET`): 帳票用のフォント・ロゴ・印影。欠けると帳票が出ないため、必ず取ります。
- 添付ファイル用の 15 個(名前は `my-erp-<機能>-attachments`。一覧は [3-2](#3-2-取得の手順) のコマンドにあります)。
- `QUATES_BUCKET` と `SYSTEM_BUCKET` には、旧バケットからの移行前のファイルも残っています。両方を取ってください。

### 1-4. 対象にしないもの

- **秘密の値**: `API_KEY`・`SESSION_SECRET`・`SETUP_TOKEN`(Secrets Store)、`FRONTEND_URL`・`FRONTEND_BASE_URL`(Worker の Secret)。戻すときに登録し直します([4-5](#4-5-秘密の値を登録し直す))。
- **Queues**(監査ログのやり直し用キュー): 保存期間は24時間の一時置き場で、中身を取り出せません。
- 設定ファイル(`wrangler.jsonc` など)は Git で管理しています。

---

## 2. 戻す方法は2つ

| | (1) すぐ戻す: D1 Time Travel | (2) バックアップから戻す |
|---|---|---|
| 使う場面 | 誤って消した・壊したことに、すぐ気づいたとき | 7日より前の状態が必要なとき、データベースが無くなったとき |
| 戻せる範囲 | D1 のデータベースだけ(その時点に丸ごと上書き) | D1・KV・R2 |
| 戻せる期限 | **過去7日間まで**(Free プラン) | 取ったファイルがある限り |
| 作業 | 数コマンド([4-1](#4-1-time-travel-で戻すd1-のみ)) | 新しい空のデータベースへ取り込み、接続先を切り替える([4-2](#4-2-バックアップから戻す)〜[4-5](#4-5-秘密の値を登録し直す)) |

---

## 3. バックアップ(取る)

### 3-1. 保存場所と頻度

- 保存先は Cloudflare の外(社内の NAS など)にします。Git には入れないでください(ユーザーのパスワードのハッシュなどが入ります)。
- フォルダは自分だけが読み書きできる権限で作ります(Linux・Mac・Git Bash: `mkdir -m 700`。Windows の書き方は未確認)。
- **週1回以上**取ります。Time Travel の7日より短い間隔にするためです(提案。決定事項ではありません)。
- 書き出し中は、そのデータベースへの問い合わせが止まります。業務時間外に行ってください。

### 3-2. 取得の手順

Staging は、`OUT` のフォルダ名を `staging` にし、データベース名を `my-erp-db-staging` と `my-erp-shared-db-staging` の2つに変えます。KV のコマンドには `--env staging` を付け、R2 のバケット名の末尾には `-staging` を付けます。

```bash
cd packages/backend
STAMP=$(date +%Y%m%d-%H%M)
OUT=<保存先>/production/$STAMP
mkdir -m 700 -p "$OUT/db" "$OUT/kv" "$OUT/r2"

# D1: データベースごとに1回(本番は6回。Staging は2回)
for db in my-erp-db my-erp-log-db my-erp-otp-db my-erp-journal-db my-erp-deals-db my-erp-ui-db; do
  npx wrangler d1 export "$db" --remote --compatibility=d1 --output="$OUT/db/${db}_$STAMP.sql"
done

# KV: config キーだけ
npx wrangler kv key get "config" --binding=COMPANY_SETTINGS --remote > "$OUT/kv/config_$STAMP.json"

# R2: バケットごと(rclone。下の設定が必要)
for b in system my-erp-quates-attachments my-erp-products-attachments my-erp-partners-attachments my-erp-warehouses-attachments my-erp-shipment-instructions-attachments my-erp-receipt-instructions-attachments my-erp-purchase-requisitions-attachments my-erp-purchase-orders-attachments my-erp-sales-orders-attachments my-erp-sales-invoices-attachments my-erp-billing-attachments my-erp-purchase-recognitions-attachments my-erp-acceptance-inspections-attachments my-erp-delivery-notes-attachments my-erp-deals-attachments; do
  rclone copy "r2:$b" "$OUT/r2/$b" --transfers=4
done
```

- 取得のあと、[5-1](#5-1-件数と整合性) の件数を取り、同じフォルダに記録を残します(日時・環境・データベースごとの件数・R2 のバケットごとのファイル数)。
- rclone の設定(remote 名 `r2`): `type = s3`・`provider = Cloudflare`・`endpoint = https://<ACCOUNT_ID>.r2.cloudflarestorage.com`。アクセスキーは R2 の API トークンで作り、権限は**読み取りのみ**にします。値は端末の設定ファイルだけに書きます。rclone の R2 向けの設定は、公式ドキュメントで確かめていません(**要確認**)。

### 3-3. 自動で取る(手元の PC で定期実行)

`infra/scripts/d1-backup.mjs` が [3-2](#3-2-取得の手順) の手順を自動で行います。Linux と Windows で動きます。追加の npm パッケージは使いません。

- 取るもの: D1(本番 6 個・Staging 2 個)・KV(`config` キー)・R2(16 バケット。`SKIP_R2=true` で省略できます)。
- 保存先: `<BACKUP_ROOT>/<環境>/<YYYYMMDD-HHMM>/{db,kv,r2,summary.json}`(環境は `staging` か `production`)。
- **全部成功したときだけ** `last-success`(最後に成功した日時)を更新します。1 つでも失敗すると更新しません。
- 保存期間(既定 90 日)を過ぎた保存フォルダは、**成功したあとに**削除します。`YYYYMMDD-HHMM` の名前のフォルダだけが対象です。
- 件数の記録([5-1](#5-1-件数と整合性))は、自動では取りません。
- **D1 の書き出しの間、そのデータベースへの問い合わせが止まります。業務時間外に実行してください**(例: 日曜 03:00)。

#### 3-3-1. 初回の準備

1. **Cloudflare の API トークンを作ります**(ダッシュボードの「ユーザーのプロフィール → API トークン」)。権限は次の 2 つだけにします。
   - アカウント・D1: **編集**(D1 の書き出しに必要)
   - アカウント・Workers KV Storage: **読み取り**
   - **有効期限を決めます**(例: 1 年)。切れると取得が失敗します。期限の前に作り直し、設定ファイルを更新してください。
   - トークンの値は、チャット・Git・画面に貼らないでください。
2. **設定ファイルを作ります。** Git の外に置きます。
   - Linux: `~/.config/erp-backup/env`
   - Windows: `%USERPROFILE%\.config\erp-backup\env`
   - 書き方は KEY=VALUE の行です(`#` で始まる行は説明です)。値は例なので、実際の値に置き換えてください。

   ```
   # 保存先(絶対パス。Cloudflare の外。Git の中には置かない)
   BACKUP_ROOT=/home/<ユーザー名>/erp-backups
   # 保存期間(日)。省略時は 90
   RETENTION_DAYS=90
   # --check が警告する日数。省略時は 8
   MAX_AGE_DAYS=8
   # true にすると R2 を取らない(rclone を設定していないときだけ)。省略時は false
   SKIP_R2=false
   CLOUDFLARE_API_TOKEN=<上で作ったトークン>
   CLOUDFLARE_ACCOUNT_ID=<アカウント ID>
   ```

   - スクリプトは、この値を画面にもログにも出しません(`****` に置き換えます)。
   - 知らないキーは無視し、キーの名前だけを表示します。
3. **設定ファイルの権限を制限します。**
   - Linux: `chmod 700 ~/.config/erp-backup` と `chmod 600 ~/.config/erp-backup/env`。他のユーザーが読める権限だと、スクリプトが警告します。
   - Windows(cmd または PowerShell): 自分だけが読めるようにします。

     ```
     icacls "%USERPROFILE%\.config\erp-backup\env" /inheritance:r /grant:r "%USERNAME%:R"
     icacls "%USERPROFILE%\.config\erp-backup\env"
     ```

     2 行目で、自分のアカウント以外が表示されないことを確かめます。Windows の権限は、スクリプトは確認しません。
   - 保存先フォルダも同じように自分だけにします(Windows): `icacls "<BACKUP_ROOT>" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`。
4. **rclone を設定します**(R2 を取る場合)。[3-2](#3-2-取得の手順) の下の説明のとおり、remote 名は `r2`、権限は読み取りのみにします。rclone の設定ファイルは既定の場所のままで構いません。rclone を使わないときは `SKIP_R2=true` にします。
5. **依存関係を入れます**(リポジトリのルートで、最初の 1 回だけ)。

   ```bash
   npm ci
   ```

   スクリプトは `packages/backend/node_modules/wrangler` を使います。npx は使いません(理由はスクリプトの冒頭に書いています)。

#### 3-3-2. 手動で実行する

リポジトリのルートで実行します(Linux・Windows 共通)。

```bash
node infra/scripts/d1-backup.mjs --env staging --dry-run   # 実行するコマンドを表示するだけ(何も実行・作成しない)
node infra/scripts/d1-backup.mjs --env staging             # 取得する
node infra/scripts/d1-backup.mjs --env staging --check     # 最後の成功を確認する
```

- `--env` は必須です。本番は `--env production` を付けます。
- `--config <ファイル>` で、別の場所の設定ファイルを指定できます。
- 終了コード: `0` は成功・OK、`1` は失敗(または `--check` の警告)、`2` は使い方・設定ファイルの誤りです。

#### 3-3-3. 定期実行(Linux: cron)

毎週日曜 03:00 に本番を取り、毎日 09:00 に確認します。パスは実際の場所に置き換えてください。cron は PATH が短いため、node の場所は絶対パスで書きます(`command -v node` で確かめられます)。

```bash
mkdir -p ~/.local/state/erp-backup
crontab -e
```

```cron
# 毎週日曜 03:00 に本番を取る
0 3 * * 0 /usr/bin/node /home/<ユーザー名>/SSSalesManagementSystem/infra/scripts/d1-backup.mjs --env production >> /home/<ユーザー名>/.local/state/erp-backup/cron.log 2>&1
# 毎日 09:00 に最後の成功を確認する(警告は cron.log に出る。通知は送らない)
0 9 * * * /usr/bin/node /home/<ユーザー名>/SSSalesManagementSystem/infra/scripts/d1-backup.mjs --env production --check >> /home/<ユーザー名>/.local/state/erp-backup/cron.log 2>&1
```

- Staging も取る場合は、`--env staging` の行を別の時刻で足します。
- PC がスリープ中や電源オフのときは、cron は実行されません。毎日の `--check` で気付けます。

#### 3-3-4. 定期実行(Windows: タスク スケジューラ)

`schtasks` で登録します。`<node.exe>` は `where node` で表示される場所、`<リポジトリ>` はこの repo の場所に置き換えてください。

```bat
schtasks /Create /TN "ERP バックアップ(Staging)" /SC WEEKLY /D SUN /ST 03:00 /TR "\"<node.exe>\" \"<リポジトリ>\infra\scripts\d1-backup.mjs\" --env staging"
schtasks /Create /TN "ERP バックアップ確認(Staging)" /SC DAILY /ST 09:00 /TR "\"<node.exe>\" \"<リポジトリ>\infra\scripts\d1-backup.mjs\" --env staging --check"
```

- ログオンしたときに確認したいときは、`/SC ONLOGON` で `--check` のタスクを登録します。
- 登録の確認は `schtasks /Query /TN "ERP バックアップ(Staging)"`、手動の実行は `schtasks /Run /TN "ERP バックアップ(Staging)"` です。
- タスクは、そのユーザーがログオンしているときに動きます。PC がスリープ中や電源オフのときは動きません。
- タスクの画面の出力は残りません。記録は下の `backup.log` で確かめてください。
- 未確認: Windows での登録と実行は、まだ確かめていません。最初は手動の実行と `--dry-run` で確かめてください。

#### 3-3-5. ログと結果の場所

| 場所 | 中身 |
|---|---|
| `<BACKUP_ROOT>/<環境>/backup.log` | 実行のたびの記録(開始・完了・失敗と理由)。秘密の値は書きません。Windows の定期実行はここを見ます |
| `<BACKUP_ROOT>/<環境>/<日時>/summary.json` | その回の結果(ステップごとの成功・失敗、ファイルの件数と大きさ) |
| `<BACKUP_ROOT>/<環境>/last-success` | 最後に全部成功した日時(ISO 形式) |
| `~/.local/state/erp-backup/cron.log`(Linux) | cron の出力とエラー |

#### 3-3-6. `--check` が警告したとき

`【警告】` が出たら、次の順で確かめます。

1. `backup.log` の末尾を見ます。「失敗」があれば、その理由を見ます。
   - `Authentication`・`Unauthorized`・`401`・`403` などが出ているとき: API トークンの期限切れか、権限の不足です。トークンを作り直し、設定ファイルを更新します([3-3-1](#3-3-1-初回の準備))。
   - `rclone` の失敗、または「rclone が見つかりません」: rclone の設定を確認します。一時的に取らないなら `SKIP_R2=true` にします(R2 が取られないことを理解したうえで)。
   - 「wrangler が見つかりません」: リポジトリのルートで `npm ci` を実行します。
2. 「成功記録がありません」と出たとき: 初回か、`BACKUP_ROOT` が違うか、定期実行が登録されていません。手動で一度実行します。
3. 「N 日経過」と出たとき: 定期実行が動いていません(PC が止まっていた・タスクが無効・ログオンしていない)。手動で実行します。
4. 手動の実行が成功すれば、警告は消えます。`--check` で `OK` になることを確かめます。

失敗した回の保存フォルダは残ります。自動では消しません。内容を確かめてから、手で消して構いません。

#### 3-3-7. 戻し方

戻し方は変わりません。[4-2](#4-2-バックアップから戻す)〜[4-5](#4-5-秘密の値を登録し直す) の手順のとおりです。自動で取ったフォルダの中身は、手動で取ったものと同じ形式です。

#### 3-3-8. 注意

- Linux では、保存先と各回のフォルダを `700` で作ります。KV の値・`summary.json`・`last-success` は `600` で書きます。D1 の SQL と R2 のファイルは、wrangler と rclone が作るため、ファイルの権限は既定のままです(フォルダの `700` で守ります)。Windows の権限は、上の `icacls` で利用者が設定します。
- 設定ファイル・保存先・rclone の設定は、Git に入れないでください。
- 取る場所は PC 上のフォルダだけです。別の場所へのコピー(NAS への同期など)は、この仕組みには入っていません。

---

## 4. 戻す(復元)

### 4-1. Time Travel で戻す(D1 のみ)

```bash
cd packages/backend
npx wrangler d1 time-travel info <NAME>                                       # 今の bookmark を控える(読み取りだけ)
npx wrangler d1 time-travel info <NAME> --timestamp=<UNIX秒 または RFC3339>      # 戻したい時点を確認(読み取りだけ)
npx wrangler d1 time-travel restore <NAME> --timestamp=<UNIX秒 または RFC3339>
```

- 出力された**新しい bookmark を控えます**。戻した操作を取り消すときは、`npx wrangler d1 time-travel restore <NAME> --bookmark=<控えた BOOKMARK>` を実行します。
- 戻すと、データベースの中身が丸ごと置き換わります。戻した時点より後のデータは消えます。実行中の処理は中断され、画面にエラーが出ます。
- 時刻の作り方(Linux): `date -d "2026-12-02 14:00 JST" +%s`(Mac の書き方は要確認)。
- 戻したあとは [5-1](#5-1-件数と整合性) で確認します。

### 4-2. バックアップから戻す

既存のデータベースは上書きしません。新しい空のデータベースを作り、そこへ取り込みます。

1. **承認を得る**(データベースの作成と、後の切り替えのため)。
2. **空のデータベースを作る。** Free プランは1アカウント10個までです。先に数を確かめます。

   ```bash
   npx wrangler d1 list --json | jq -r '.[].name'                 # 名前だけを表示(ID は表示しない)
   npx wrangler d1 create <新しい NAME> --update-config=false </dev/null
   ```

   - `--update-config=false` を付けます。付けないと、wrangler が `wrangler.jsonc` に書き込もうとします。`</dev/null` は入力待ちで止まらないためです(Git Bash・Linux・Mac。PowerShell の書き方は未確認)。
   - Terraform で作る方法が推奨です([infra/README.md](../../infra/README.md) の「リソースを追加・変更するとき」)。

3. **書き出した SQL を並べ直す**(リポジトリのルートから。入力ファイルは変更されません)。

   ```bash
   node infra/scripts/d1-reorder-export.mjs <入力.sql> <出力_reordered.sql>
   ```

   - 書き出しはテーブルの名前の順なので、並べ直さないと「no such table」で失敗します。
   - スクリプトは先頭に `PRAGMA foreign_keys = OFF;` も書きます。`defer_foreign_keys` だけでは、コミットの時に「FOREIGN KEY constraint failed」で失敗するためです。
   - 出力ファイルが既にあるときは止まります(上書きしません)。

4. **取り込む。**

   ```bash
   cd packages/backend
   npx wrangler d1 execute <新しい NAME> --remote --file=<並べ直したファイル> -y
   ```

   - 失敗したら、原因を直し、**空のデータベースを作り直して**、最初からやり直します。
   - 「Statement too long」が出たら、大きい INSERT を行数で分けます。1つの値が 100,000 バイトを超える場合は、この方法では解決しません(要確認)。

5. **中身を確認する**([5-1](#5-1-件数と整合性))。

6. **`d1_migrations`**: 書き出した SQL には、この記録も入っています。**取り込んだあとに `wrangler d1 migrations apply` を実行しないでください**(同じテーブルを作ろうとして失敗します)。行数と最後の行が、戻す前の記録と一致するかを確認します。
   - Staging の `my-erp-shared-db-staging` は、5つのバインディングで `d1_migrations` を1つ共有しています(13 行)。

### 4-3. 接続先を切り替える(承認後)

1. Terraform の出力を確認します(ID は画面に貼らないでください)。
2. 切り替えの設定を変更し、承認を得てから `node infra/scripts/sync-wrangler.mjs --write` で `wrangler.jsonc` を作り直します。`wrangler.jsonc` は直接編集しません。どのファイルを、どう変えるかは、切り替えの前に担当者と確認してください(**要確認**)。
3. [release.md](release.md) の手順で、Backend → Frontend の順に反映します(Staging は 3-3・3-4、本番は 4)。
4. 切り替えの前に、利用者に連絡します。切り替えの最中は、アプリを使えなくなる時間があります。

### 4-4. KV と R2 を戻す

- **KV**: 取得したファイルを書き戻します。

  ```bash
  cd packages/backend
  npx wrangler kv key put "config" --path=<取得したファイル> --binding=COMPANY_SETTINGS --remote
  ```

  - 取得したファイルは `config` キー1つの値(JSON)です。`--path` でファイルの中身をそのまま値として書きます(Staging は `--env staging` を付けます)。
  - `KV_PERMISSIONS` は空のままにします。Backend が必要なときに作り直します。
- **R2**: 取得したフォルダを、バケットへ書き戻します。

  ```bash
  rclone copy "<保存先>/production/<日時>/r2/<BUCKET>" "r2:<BUCKET>" --transfers=4
  ```

  - バケットが無い場合は、Terraform か `npx wrangler r2 bucket create <BUCKET>` で作ります。
  - `system` は、リポジトリの資材からも戻せます([README の 6-8](../../README.md#6-8-帳票用のフォントロゴ印影をアップロードする)。Staging は [5-8](../../README.md#5-8-帳票用のフォントロゴ印影をアップロードする))。

### 4-5. 秘密の値を登録し直す

- Secrets Store(`API_KEY`・`SESSION_SECRET`・`SETUP_TOKEN`): [README の 6-3](../../README.md#6-3-秘密の値を登録する)(Staging は [5-3](../../README.md#5-3-秘密の値を登録する))を参照してください。登録されている名前だけを確認するには、`npx wrangler secrets-store secret list <STORE_ID> --remote` を使います(値は表示されません)。
- Worker の Secret(`FRONTEND_URL`・`FRONTEND_BASE_URL`): `npx wrangler secret put <名前>` で登録し直します(Staging は `--env staging`)。
- 値はチャットに貼らず、端末の入力で登録してください。`API_KEY` は Frontend と Backend で同じ値にします。`SESSION_SECRET` を変えると、既存のログインは全員無効になります。

---

## 5. 戻した後の確認

### 5-1. 件数と整合性

1. テーブルの名前を取ります。

   ```bash
   npx wrangler d1 execute <NAME> --remote --command "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name;"
   ```

2. テーブルの件数を、**5テーブルずつ**のクエリで取り、取得時の記録と比べます。多くのテーブルを1つのクエリに並べると、「too many terms in compound SELECT」で失敗します。

   ```bash
   npx wrangler d1 execute <NAME> --remote --command "SELECT 'users' AS tbl, COUNT(*) AS cnt FROM users UNION ALL SELECT 'partners', COUNT(*) FROM partners UNION ALL SELECT 'units', COUNT(*) FROM units UNION ALL SELECT 'items', COUNT(*) FROM items UNION ALL SELECT 'roles', COUNT(*) FROM roles;"
   ```

3. 整合性: 結果が `ok` であることを確認します(`PRAGMA integrity_check;` は、D1 のリモートでは `SQLITE_AUTH` で拒否されます)。

   ```bash
   npx wrangler d1 execute <NAME> --remote --command "PRAGMA quick_check;"
   ```

4. 外部キー: 結果が 0 行であることを確認します。

   ```bash
   npx wrangler d1 execute <NAME> --remote --command "PRAGMA foreign_key_check;"
   ```

5. `d1_migrations` の行数と最後の行が、戻す前の記録と一致することを確認します。
6. 売上・請求などの合計値を、戻す前の記録と比べます(担当者が決めた項目)。

### 5-2. 画面での確認

- ログインできる/業務データ(伝票・マスタ)が見える/監査ログが見える(`DB_LOG`)
- 帳票の PDF が出る(`SYSTEM_BUCKET` の確認)
- スマートフォンの幅でも確認する([README の画面幅別の表示確認](../../README.md#画面幅別の表示確認実ブラウザ))

---

## 注意

- Time Travel は、指定した時点の状態に**上書き**します。戻したあとの操作は、控えた bookmark で取り消せます。
- Time Travel の復元の回数の上限は、公式ドキュメントで確認できていません(要確認)。
- `--compatibility=d1` は毎回明示してください。既定の値は `--help` に出ないため、確認できていません(要確認)。
- 大きい整数(64 bit)は、読み出しの時に値が変わることがあります。金額などは、件数と合計値で確認してください。
- Windows(PowerShell)の書き方は未確認です。Git Bash での手順を基準にしてください。

関連: [変更を反映する流れ](release.md)・[全体設計](../architecture/overview.md)・[インフラ(Terraform)](../../infra/README.md)・[README の8章(ロールバック)](../../README.md#8-問題が起きたときロールバック)
