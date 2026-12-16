# 変更を反映する流れ(コマンドライン)

コードの変更を、Staging → 本番に反映する手順です。CI/CD(自動ビルド・自動デプロイ)は使わず、手元の端末からコマンドで行います。
初めての環境の構築は、プロジェクトルートの [README.md](../../README.md) の4〜6章を参照してください。

## 1. 全体の流れ

```text
ローカルで変更・テスト
  → コミット・push
  → Staging に反映(migration → Backend → Frontend)
  → Staging で確認(不具合はバグ票に記録)
  → main にマージ・タグ付け・GitHub Release(4章)
  → 本番に反映(migration → Backend → Frontend)
  → 本番で確認
```

- **必ず Staging で確認してから本番に反映します。**
- 反映の順番は、**migration → Backend → Frontend** です。
  - migration が先: 新しいコードが、新しいテーブル・列を使うため
  - Backend が Frontend より先: Frontend は Service Binding で Backend に直接つながるため
- wrangler のコマンドは、`--env staging` を付けると Staging、付けないと本番が対象です([README の2章の表](../../README.md#staging-と本番の指定方法コマンドごと))。

## 2. 反映する前に(ローカル)

[テストの実施方法とルール](testing.md) の「変更を反映する前のチェックリスト」を確認します。最低限、次を実行します。

```bash
cd packages/backend
npm test && npx tsc --noEmit
cd ../frontend
npm test && npx tsc --noEmit
cd ../..
node packages/backend/scripts/db-docs/generate-db-docs.mjs --check   # スキーマを変えた場合
```

変更をコミットし、GitHub に push します。

## 3. Staging に反映する

`wrangler login` 済みのターミナルで、リポジトリのルートから始めます。

> **⚠ Terraform 用のトークンを外してから進めます。** wrangler は、環境変数 `CLOUDFLARE_API_TOKEN` があると `wrangler login` の代わりにそのトークンを使います。
> Terraform 用のトークン(D1・R2・KV の権限のみ)のままだと、Worker のデプロイなどが権限不足で失敗します。
>
> ```bash
> unset CLOUDFLARE_API_TOKEN                  # Git Bash / Linux / Mac
> Remove-Item Env:CLOUDFLARE_API_TOKEN        # PowerShell
> ```


### 3-1. 最新のコードと設定を用意する

```bash
git pull
node infra/scripts/sync-wrangler.mjs --write     # wrangler.jsonc.example の変更を反映(実ID・ストアIDは引き継がれる)
npm ci                                           # リポジトリのルートで1回(npm workspaces。backend・frontend・report-renderer の依存をまとめて入れる)
```

`npm ci` はリポジトリのルートで1回実行すれば足ります(各パッケージで個別に `npm ci` する必要はありません)。`sync-wrangler.mjs` の出力には D1・KV・Secrets Store の実際の ID が含まれるため、画面に表示・貼り付けをしないでください。

### 3-2. migration を確認・適用する

未適用の migration があるかを、6つの DB すべてで確認します。

```bash
cd packages/backend
for db in DB DB_LOG DB_OTP DB_JOURNAL DB_DEALS DB_UI; do
  echo "== $db"; npx wrangler d1 migrations list $db --env staging --remote
done
```

PowerShell の場合:

```powershell
cd packages/backend
foreach ($db in "DB","DB_LOG","DB_OTP","DB_JOURNAL","DB_DEALS","DB_UI") {
  "== $db"; npx wrangler d1 migrations list $db --env staging --remote
}
```

未適用があった DB だけ適用します。**適用した migration は元に戻せない**ので、適用する `.sql`(`packages/backend/drizzle/<DB>/`)の中身を先に読みます。

```bash
npx wrangler d1 migrations apply DB --env staging --remote     # 例: 業務DBに未適用があった場合
```

### 3-3. Backend を反映する

```bash
# packages/backend にいる状態で
npx wrangler deploy --env staging
```

### 3-4. Frontend を反映する

```bash
cd ../frontend
export NEXT_PUBLIC_TURNSTILE_SITE_KEY="$(grep '^NEXT_PUBLIC_TURNSTILE_SITE_KEY=' .env.staging.local | cut -d= -f2-)"
npm run build
npx wrangler deploy --env staging
```

- ビルドの前に、Turnstile のサイトキーを環境変数に読み込みます(`.env.staging.local` は Git 管理外)。読み込まずに作ると確認欄が表示されず、ログインは 403(ボット対策の確認に失敗)になります(Worker が token を必須にしているため)。
- `npm run build` は、`next build` の後に `scripts/csp/generate-csp-headers.mjs` を実行し、ページごとのスクリプトの実行元の制限
  (Content-Security-Policy)を `out/_headers` に追記します。`next build` だけで済ませると、この制限が付かないため、必ず `npm run build` を使ってください。

表示の中に `env.BACKEND (my-erp-backend-staging)` があれば、Staging の Backend につながっています。

### 3-5. Staging で確認する

- ログインできる
- 変更した画面・機能が動く(スマートフォン幅でも確認する)
- 帳票 PDF を出力できる(帳票に関わる変更の場合)

エラーの内容は、ログで確認できます(`packages/backend`・`packages/frontend` それぞれで実行)。

```bash
npx wrangler tail --env staging
```

`wrangler tail` は、見ている間に起きたことだけを表示します。過去のエラーは、下の「7. 問題が起きたとき」の Workers Logs で探します。

見つかった不具合は、その場で直さず、バグ票の一覧に記録してから、直す内容を相談して決めます。

### 3-6. Turnstile(ボット対策)の設定(Staging)

ログイン・パスワード再設定・初期管理者の登録に使う Turnstile は、Terraform では作りません(秘密の値が tfstate に平文で残るため)。次の手順で作り、値は Git 管理外の場所と Secrets Store に置きます。

- ウィジェットの作成(Staging の Frontend の workers.dev のホスト名を指定)

  ```bash
  npx wrangler turnstile widget create my-erp-login-staging --domain my-erp-frontend-staging.tohonokai.workers.dev --mode managed --json
  ```

- サイトキーと秘密の値は `packages/frontend/.env.staging.local` に書きます(サイトキーは `NEXT_PUBLIC_TURNSTILE_SITE_KEY`)。このファイルは Git 管理外で、ファイルの権限は 600 にします。
- 秘密の値は Secrets Store に登録します。値は画面に出さず、標準入力で渡します。`<store-id>` は `wrangler.jsonc` の Secrets Store の store_id です。

  ```bash
  npx wrangler secrets-store secret create <store-id> --name TURNSTILE_SECRET_KEY_STAGING --scopes workers --remote
  ```

- 秘密の値を見直すとき: ダッシュボードの Turnstile → 該当のウィジェットを開く、または `npx wrangler turnstile widget get <サイトキー>`(秘密の値が表示されるため、画面共有やログに残る場所では実行しない)。
- 秘密の値を作り直す(ローテーション)とき: ダッシュボードでシークレットを回転させ、新しい値で Secrets Store を更新します(`npx wrangler secrets-store secret update <store-id> ...`。引数は `npx wrangler secrets-store secret update --help` で確認)。あわせて `.env.staging.local` の値も更新し、Frontend を作り直して反映します。
- サイトキーと秘密の値は必ず両方そろえて設定します。秘密の値だけだと、確認欄が出ないのにログインできなくなります。サイトキーだけだと、確認欄は出ても確認は行われません。

## 4. main へのマージとタグ付け(リリース)

Staging で確認が済んだら、作業ブランチを main にマージし、版のタグを付けて GitHub Release を作ります。本番には、このタグを付けた main を反映します(5章)。

- **コマンドは1つずつ実行し、毎回結果を確かめてから次に進みます。** 複数のコマンドをまとめて流すと、途中で失敗しても後のコマンド(タグの push など)が実行されることがあります(2026-12-16 に、マージに失敗したまま古い main にタグを付けて push した)。
- 版の番号: 機能の追加・まとまった修正は `v0.x.0`、修正だけは `v0.x.y` を上げます(例: v0.8.0 → v0.9.0、v0.5.0 → v0.5.1)。
- 以下の例の `<作業ブランチ>`・`v0.9.0` は、その時の名前と版に置き換えます。

### 4-1. 準備を確かめる

```bash
git status --short                   # 何も出ないこと(コミットしていない変更が無い)
git fetch origin
git status -sb | head -1             # 作業ブランチが origin と同じこと(ahead・behind が出ない)
git rev-parse main origin/main       # 2行が同じこと
git tag --sort=-v:refname | head -3  # 直前の版
git diff --name-only main..HEAD -- packages/backend/drizzle   # migration の有無(リリースノートに書く)
```

- 手元の main には GitHub との追跡の設定が無いため、`git pull` は使いません。`git rev-parse` で GitHub の main と同じことを確かめます。
- main と origin/main が違う時は、ここで止めて原因を確かめます(`git log --oneline main..origin/main`)。

### 4-2. main にマージする

```bash
git checkout main
git rev-parse HEAD origin/main       # 2行が同じこと
printf '%s\n' "Merge branch '<作業ブランチ>': <今回の主な内容>" > /tmp/merge-msg.txt
git merge --no-ff -F /tmp/merge-msg.txt <作業ブランチ>
git log --oneline -2                 # 1行目がマージのコミット、2行目が作業ブランチの最後のコミット
```

- マージのメッセージはファイルで渡します(`git merge` では `-F -` の標準入力は使えません)。
- 競合が出た時は `git merge --abort` で戻し、作業ブランチ側で解決してからやり直します。

### 4-3. タグを付けて push する

```bash
git tag -a v0.9.0 -m "Release v0.9.0" -m "$(git log -1 --format=%s)"
git rev-parse v0.9.0^{commit} HEAD   # 2行が同じこと(タグがマージのコミットに付いた)
git push origin main
git push origin v0.9.0
git rev-parse origin/main            # マージのコミットと同じこと
git ls-remote --tags origin 'v0.9.0^{}'   # 同じコミットを指すこと
git checkout <作業ブランチ>
```

### 4-4. GitHub Release を作る

```bash
gh release view v0.8.0               # 前の版のリリースノート(書き方の参考)
gh release create v0.9.0 --title "v0.9.0" --notes-file release-notes.md --verify-tag --latest
gh release list --limit 2            # v0.9.0 が Latest になっていること
```

リリースノート(`release-notes.md`。リポジトリの外に作る)には、次を書きます。

- 主な変更: 機能のまとまりごとに、バグ票の ID を付けて書く
- 反映の手順: migration の有無(ある時は、どの DB に、どのファイルを、Backend より先に適用するか)、Backend → Frontend の順、依存が変わった時は反映の前に `npm ci`

### 4-5. 誤ったタグを push してしまった時

```bash
gh release delete v0.9.0             # GitHub Release を作っていた時だけ
git tag -d v0.9.0                    # 手元のタグを消す
git push origin :refs/tags/v0.9.0    # GitHub のタグを消す
git ls-remote --tags origin v0.9.0   # 何も出ないこと
```

- タグを取り込んだ人がいる時は、その人の手元でも `git tag -d v0.9.0` をしてから取り込み直してもらいます。
- 消したら、4-1 の確かめからやり直します。

## 5. 本番に反映する

Staging と同じ手順を、`--env staging` を**付けずに**行います。

```bash
# 4章でマージ・タグ付けした main にいる状態で、3-1 と同じ(sync-wrangler・npm ci)は済んでいる前提

cd packages/backend
for db in DB DB_LOG DB_OTP DB_JOURNAL DB_DEALS DB_UI; do
  echo "== $db"; npx wrangler d1 migrations list $db --remote
done
npx wrangler d1 migrations apply DB --remote     # 未適用があった DB だけ

npx wrangler deploy                              # Backend

cd ../frontend
export NEXT_PUBLIC_TURNSTILE_SITE_KEY="$(grep '^NEXT_PUBLIC_TURNSTILE_SITE_KEY=' .env.prod.local | cut -d= -f2-)"   # 本番のサイトキー(Staging の値が残っていても上書きする)
npm run build
npx wrangler deploy                              # Frontend(表示に env.BACKEND (my-erp-backend) があること)
```

本番を初めて作る時は、この手順ではなく [README の6章](../../README.md#6-本番の構築)(Turnstile・キューの用意と、公開前に決めることを含む)を行います。

反映後、本番でもログインと、変更した画面の主な操作を確認します。

## 6. 変更の内容によって追加で必要な作業

| 変更の内容 | 追加で必要な作業 | 手順 |
|---|---|---|
| DB のスキーマを変えた | migration の適用(3-2) | 上のとおり |
| `wrangler.jsonc.example` を変えた(バインディングの追加など) | `node infra/scripts/sync-wrangler.mjs --write` で `wrangler.jsonc` を作り直す | 3-1 |
| D1・R2・KV を追加した | Terraform でリソースを作ってから、`wrangler.jsonc` を作り直す | [infra/README.md](../../infra/README.md) の「リソースを追加・変更するとき」 |
| 秘密の値(Secrets Store)を追加した | Staging(`<名前>_STAGING`)・本番の両方に登録する | README の5-3 / 6-3 |
| Worker の Secret(`FRONTEND_URL` など)を変えた | `wrangler secret put <名前>`(Staging は `--env staging`) | README の5-7 / 6-7 |
| 帳票のフォント・ロゴ・印影を変えた | R2 にアップロードし直す(または管理画面から) | README の5-8 / 6-8 |
| 画面の定義(`screens.ts`)に画面を追加した | 反映後、管理画面の「画面・権限マスタ」で、必要なロールに権限を付ける | ― |

## 7. 反映した記録

何をいつ反映したかは、次のコマンドで確認できます。

```bash
git log --oneline -10                              # 反映したコード
cd packages/backend
npx wrangler deployments list --env staging       # Worker の反映履歴(本番は --env staging なし)
npx wrangler d1 migrations list DB --env staging --remote   # 適用済みの migration
```

## 8. 問題が起きたとき

### エラーの詳細を調べる(問い合わせ番号)

サーバーで予期しないエラーが起きると、画面には「〇〇に失敗しました(問い合わせ番号: xxxxxxxx)」とだけ表示されます
(エラーの内部情報は画面に出さない)。詳細(エラーの内容・スタックトレース)は、Backend のログに
`[500] errorId=xxxxxxxx GET /api/...` の形で残ります。

- **過去のエラーを探す(Workers Logs)**: Cloudflare のダッシュボード → Workers & Pages → `my-erp-backend-staging`(本番は `my-erp-backend`)
  → 「ログ」(Observability)で、問い合わせ番号(例: `errorId=1a2b3c4d`)を検索します。
  - Backend の `wrangler.jsonc.example` の `"observability": { "enabled": true }` で有効にしています(本番・Staging とも)。
  - 無料プランでは1日20万件まで・3日間保存です。3日より前のエラーは残りません。
- **今起きていることを見る**: `packages/backend` で `npx wrangler tail --env staging`(本番は `--env staging` なし)。


Worker を1つ前のバージョンに戻す方法と、D1 を過去の時点に戻す方法は、[README の8章](../../README.md#8-問題が起きたときロールバック) を参照してください。
Worker を戻しても、適用済みの migration と DB のデータは戻りません。
D1 の書き出し(バックアップ)と、復元の手順は [バックアップと復元の手順](backup-restore.md) を参照してください。
