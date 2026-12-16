# バックエンドの構造

`packages/backend` は、Cloudflare Workers 上で動く API サーバーです(Hono + Drizzle ORM)。
システム全体の中での位置づけは [全体設計](overview.md) を参照してください。

## 1. API ドキュメント

API の一覧・リクエスト・レスポンスの形式は、Swagger UI で確認できます。**開発環境専用**です。

| 内容 | URL(ローカル) |
|---|---|
| API ドキュメント(Swagger UI) | http://localhost:8788/api/docs |
| OpenAPI 仕様(JSON) | http://localhost:8788/api/openapi.json |

- 見るには、ローカルで Backend・Frontend を起動し(README の3章)、**ログインした状態で**上の URL を開きます。
- `packages/backend/.dev.vars` に `ENABLE_API_DOCS=true` がある時だけ表示されます。Staging・本番には設定しないので、表示されません(404)。
- API ドキュメントに載るのは、ルートに `describe〇〇Route()`(`platform/openapi/describe-route.ts`)を付けた API だけです。今は全ての API に付いています。
- API を足す時は、必ず `describe〇〇Route()` を付けます。付け忘れると `src/index.test.ts` の「全ての API が仕様に載っている」のテストが失敗します。

## 2. ディレクトリ構成

```text
packages/backend/
├─ wrangler.jsonc.example      Worker の設定のひな形(wrangler.jsonc はここから生成する。Git管理外)
├─ drizzle/                    DB の migration(main / log / otp / journal / deals / ui)。変更禁止
├─ test/                       複数機能にまたがるテスト(サンプルデータの取込など)と、テスト用の DB 準備
└─ src/
   ├─ index.ts                 入口。CORS・API キーの確認・ルーターの自動割り当て・Cron の処理
   ├─ types/env.ts             Worker のバインディング(D1・R2・KV・秘密の値)の型
   ├─ constants/               画面定義(screens.ts)などの定数
   ├─ db/                      テーブル定義(Drizzle のスキーマ)。クエリは書かない
   │  ├─ schema.ts             業務DB(DB)の入口。schemas/ の各ファイルをまとめて公開する
   │  ├─ schemas/              schema-core(共通・マスタ) / schema-biz-*(販売・購買・在庫・請求・支払など分野ごと) / schema-workflow(承認)
   │  └─ *-schema.ts           audit(監査ログ) / otp / journal(仕訳) / deals(商談) / ui(表示設定)
   ├─ routes/                  機能ごとの API(下の3章)
   ├─ platform/                機能をまたいで使う共通処理(下の5章)
   ├─ workflow-engine/         承認ワークフローの共通エンジンと、対象ごとのアダプター(下の6章)
   └─ scheduled/               Cron で動く処理(通知の送信、帳票テンプレートの変換)
```

## 3. 機能(routes)

### 3-1. 領域と機能

機能は、業務の領域ごとのディレクトリに分けています。

| 領域 | ディレクトリ | 主な機能 |
|---|---|---|
| 認証 | `routes/auth` | ログイン・ログアウト・ログイン中のユーザー情報 |
| システム管理 | `routes/admin` | ユーザー・ロール・部署・画面権限・承認フロー・会社設定・メール設定・消費税・お知らせ・画面説明・監査ログ・メールログ・OTPログ・仕訳(出力・形式・連携元)・DB/R2 の閲覧 |
| マスタ | `routes/master` | 取引先・取引先担当者・納品先・商品・商品単価・商品構成・単位・勘定科目・倉庫・倉庫担当者・ロケーション・営業拠点・プロジェクト・発注点・仕訳ルール |
| 販売 | `routes/sales` | 商談・見積・受注・売上・請求・入金 |
| 購買 | `routes/purchase` | 購買申請・発注・仕入・支払 |
| 在庫 | `routes/inventory` | 入荷指示・入庫・出荷指示・出庫・在庫・棚卸・品質区分の変更・廃棄・返品 |
| 承認 | `routes/workflow` | 承認申請・承認タスク(承認・差戻し・一括承認・履歴) |
| その他 | `routes/progress` ほか | 進捗確認、伝票の完了/進行中の手動設定、ユーザーの表示設定 |

認証(`routes/auth`)の入口は `auth.service.ts`。処理は役割ごとに `auth-login.service.ts`・`auth-login-failure.service.ts`・`auth-session.service.ts`・`auth-login-otp.service.ts`・`auth-profile.service.ts`・`auth-profile-otp.service.ts` に分けている(外から呼ぶ関数の形は `auth.service.ts` のまま)。

### 3-2. URL の決まり方(自動割り当て)

`src/routes/index.ts` で公開したルーターは、`src/index.ts` が自動で `/api/{名前}` に割り当てます。
名前はキャメルケースからケバブケースに変換されます。

```ts
// src/routes/index.ts
export { unitsRouter as units } from "./master/units";                   // → /api/units
export { companySettingsRouter as companySettings } from "./admin/...";  // → /api/company-settings
```

新しい機能を追加したときは、`routes/index.ts` に1行追加するだけで URL が決まります。

### 3-3. 1つの機能のファイル構成

各機能のディレクトリは、次の4つのファイルが基本です。

```text
routes/master/units/
├─ index.ts              ルーター。URL・HTTPメソッド・入力チェックの宣言と、レスポンスの組み立て
├─ units.service.ts      業務ロジック(ステータスの判定、他の機能との連携など)
├─ units.repository.ts   DB のクエリ(Drizzle)だけ
├─ units.schema.ts       リクエストの入力チェック(Valibot)。DB のテーブル定義ではない
└─ index.test.ts         テスト
```

- 大きな機能は、`service` を役割ごとに分けます(例: 見積は `quote-crud.service.ts`・`quote-csv.service.ts`・`quote-pdf.service.ts`・`quote-mail.service.ts` など)。
- 1ファイルの目安は500行・1ファイル1つの役割です(frontend と同じ決まり)。500行を超えたら役割ごとのファイルに分けます。
- テストはソースと同じ場所に `*.test.ts` として置きます。

### 3-4. 何をどこに書くか

| ファイル | 書いてよいもの | 書いてはいけないもの |
|---|---|---|
| `index.ts`(ルーター) | URL の宣言、入力チェック(`vValidator`)の適用、HTTP ステータスの組み立て | DB のクエリ、業務ルールの判定 |
| `*.service.ts` | 業務ロジック、他の機能の **service** の呼び出し、`platform/` の利用 | 他の機能の **repository** を直接使うこと |
| `*.repository.ts` | Drizzle のクエリだけ | ステータスが変更可能かなどの業務ルール |
| `*.schema.ts` | リクエストの Valibot スキーマ | DB のテーブル定義の再定義 |
| `platform/` | 機能をまたいで使う汎用処理 | 特定の機能・テーブルを前提にした処理 |
| `workflow-engine/target-adapters/` | 承認が確定したときに、対象のテーブルへどう反映するか | 共通エンジン(`engine.ts`)のロジック |
| `db/` | テーブル定義だけ | クエリ |

### 3-5. 依存の向き

```text
routes/{機能}/index.ts
  → {機能}.service.ts
      → {機能}.repository.ts → db(テーブル定義)
      → platform/*
      → 他の機能の service(機能をまたぐときは service 経由。repository を直接使わない)
workflow-engine/engine.ts(対象の種類を知らない)
  → workflow-engine/target-adapters/registry.ts
      → 対象の機能の repository(アダプターの中でだけ、機能の DB を扱ってよい)
```

`platform/`・`db/` から特定の機能への依存(逆向き)は禁止です。

## 4. リクエストの処理(src/index.ts)

リクエストは、次の順に処理されます。

1. **CORS**: `FRONTEND_URL` と localhost からの接続だけを許可します(cookie 付き)。
2. **API キーの確認**(`/api/*`): `X-API-KEY` が `API_KEY` と一致しなければ 401 を返します。例外は次のとおりです。
   - ユーザーが0人の間の `/api/users/count`・`/api/users/setup-admin`(初期設定用)
   - 取引先・外部倉庫向けの OTP ダウンロード(`/api/{見積・受注・売上・請求・発注・検収・入出荷指示・出庫}/download-request|verify/...`)
3. **各機能のルーター**: 必要に応じて `getSession()`(`platform/auth/get-session.ts`)でログイン中のユーザーを取得し、処理します。
4. **エラー処理**: `platform/http/http-error.ts` のエラーを投げると、対応する HTTP ステータスで返ります。

| エラークラス | ステータス | 使う場面 |
|---|---|---|
| `BadRequestError` | 400 | 入力が不正、今の状態ではできない操作 |
| `ForbiddenError` | 403 | 権限が無い操作 |
| `NotFoundError` | 404 | 対象が見つからない |
| `ConflictError` | 409 | 重複・競合 |

初回のパスワードの変更が必要なユーザーは、ログイン時にセッションの cookie に印(mustChangePassword)を入れ、`platform/auth/guard-password-change.ts` が、変更が済むまでほとんどの API を 403(code: `PASSWORD_CHANGE_REQUIRED`)で止めます。許可するのは、ログイン前に使う API・プロフィールの取得・パスワードの変更・ログアウト・会社設定の取得だけです。判定は署名付き cookie だけで行い、KV・DB は読みません。パスワードを変更すると cookie を発行し直して印を外します。

初回の管理者の登録(`/api/users/setup-admin`)は、会社設定のパスワードのルールを確認します。設定がまだ無い時は既定のルールを使います。

### 4-1. エラー処理のルール

エラーの応答は、全ての API で同じ形です(入力チェックのエラーだけ `errors` に項目ごとの内容が付きます)。

```json
{ "success": false, "message": "画面に出す文言" }
```

| 場面 | 書き方 | 応答 |
|---|---|---|
| 利用者が直せる理由がある(入力・データの状態・設定の不足など) | `BadRequestError` などのエラークラス(上の表)を投げる | そのステータスと `message` |
| 想定外(プログラムの不具合・外部サービスの障害など) | 通常の `Error` を投げる(または発生したエラーをそのままにする) | 500。`message` は「〇〇に失敗しました(問い合わせ番号: xxxx)」。元のエラー文はログにだけ出す |
| 入力チェック(valibot) | `vValidator(対象, スキーマ, validationHook())` と、必ず `validationHook()` を付ける。`v.safeParse` を自分で判定する場合は `if (!parsed.success) return respondValidationError(c, parsed.issues);` | 400。`message` は、スキーマに日本語の文言があれば最初の不備の文言、無ければ「入力内容に不備があります」 |
| 本文の JSON が壊れている | 何もしない(`src/index.ts` の `rejectMalformedJson` が、各 API の前に返す) | 400。「リクエストの形式が正しくありません」 |

- ルーターの catch・`onError`・`app.onError`(`src/index.ts`)は、全て `respondError(c, err, "〇〇に失敗しました")`(`platform/http/error-handler.ts`)を呼ぶだけにします。
  catch で `isHttpError` などを個別に判定したり、`c.json({ error: ... })` を返したり、400 の応答をファイルごとの関数(`badRequest` など)で作ったりしません。
- 外部キー制約の違反など、ルーターで特定の文言に置き換えたいものだけ、`respondError` の前に分岐を書きます。
- 主キーの重複(番号が同時の保存で重なった時の D1 の `SQLITE_CONSTRAINT_PRIMARYKEY`。主キーが1列のもの)は、`respondError`(`app.onError` も同じ)が 409 の「番号が他の保存と重なりました。もう一度保存してください」にします。`isForeignKeyConstraintError` は主キーの重複を外部キー違反としては数えません。ログには、テーブル名と列名だけを出します。
- 500 の文言に `err.message` を入れません(DB のエラー文などが画面に出てしまうため)。
  例外: メール送信設定の「テスト送信」は、SMTP の設定を確かめる機能のため、SMTP サーバーの応答を文言に入れています。
- サービスの catch で別のエラーに包み直す場合は、業務エラー(`isHttpError`)と主キーの重複(`findDuplicatePrimaryKey` で判定)はそのまま投げ直し、理由や 409 を消さないようにします(`roles.service.ts`・`products.service.ts` の書き方に合わせる)。
- 一括処理(一括メール送信など)の結果の一覧に含まれる `error`(1件ごとの失敗の理由)は、エラーの応答ではなく処理の結果なので、この形の対象外です。

### 業務 API の権限(画面の権限で確かめる)

書き込みの API(POST・PUT・PATCH・DELETE)は、画面の権限(画面ごとの 登録・更新・削除)をサーバーでも確かめます。参照(GET)はサーバーでは確かめず、画面の表示制御だけで守ります(画面がほかの画面のデータを読むため)。

| 操作 | 確かめる権限 | 対象の例 |
|---|---|---|
| 登録・CSV の取込 | create | 登録・取込(`/register`・`/bulk-register`) |
| 更新・承認の申請・メール送信・取消・完了・帳票 PDF・既存の伝票への操作 | update | `PUT /:id`・`/submit-for-approval`・`/send-email`・`/cancel`・`/pdf` など |
| 削除・無効化・削除の申請 | delete | `DELETE /:id`・`/suspend`・`/request-deletion` |

- 画面の resource は `constants/screens.ts` の定義に従います。API は、その操作を行う画面の権限で確かめます。
  - 業務の別の画面から使う API は、その操作の画面で確かめます(例: 入金は請求管理の `sales_billing`、取引先の納入先は `master_partners`、倉庫の担当者は `master_warehouses`)。
  - 在庫は、出荷の画面の操作(出荷指示・出庫)は `inventory_shipping`、入荷の画面の操作(入荷指示・入庫)は `inventory_receiving`、それ以外(棚卸・廃棄・返品・一時保管など)は `inventory_audit` で確かめます(`routes/inventory/inventory-permissions.ts`)。
  - 分析の API(`/api/analytics/*`)は、各画面の `analytics_*` の read を宣言します(参照なので、上の決まりどおりサーバーでは確かめず画面の表示で守ります)。品目の分類(`analytics_item_categories`)は、登録・CSV の取込が create、紐づけの保存・分類の編集・紐づけの CSV の取込が update、削除が delete です。
  - 在庫の月次の締め(`/api/inventory-cost-closing/*`)は、画面 `accounting_inventory_cost_closing` の read(状況・明細・期首の単価の参照)と update(締め・締め直し・期首の単価の CSV の取込)で確かめます。
- 画面のボタンは、API と同じ権限で出し分けます。ボタンの表示と API の権限がずれると、押せるのに 403 になる、またはその逆が起きます。
- 複数の画面から使う操作は、権限の配列を渡します。どれか1つの権限があれば通します(例: 在庫の照会のタブからの振替・返品・廃棄の登録は、出荷・入荷・棚卸のどれかの create)。
- 本文・パスで必要な画面が変わる API は、`{ resolve, description }` を渡します。
  - 変更の申請(`/api/approvals/request-update`)は、本文の `targetType` の画面と `requestType` で決めます(`routes/workflow/approvals/approval-permission.ts`)。REGISTER は create、UPDATE(省略時も)は update、SUSPEND・DELETE は delete です。承認機能が ON のときのマスタの無効化(UPDATE で状態が suspended)は delete です。登録されていない `targetType` は 400 です。
  - 工程の完了の手動設定(`/api/document-completion/:stage/:id` の PUT)は、工程の伝票の画面の update です。
- 対象外(画面の権限では確かめない):
  - 管理者専用の API(`platform/auth/guard-admin-apis.ts` で管理者に限っている。ロール・権限・ユーザー・会社情報・メール設定・監査ログなど)
  - 本人の操作(ログイン・プロフィール・表示設定)
  - 承認の判定(承認タスクの承認・差戻し)。画面の権限ではなく、承認者かどうかを `assertCanDecideTask` で確かめます
  - 社外向けのダウンロード(ログイン前。OTP で確認)
  - POST でも書き込まない API(プレビュー・出力など。例: 一括出荷の計画、仕訳のプレビュー、振込データの出力)

## 判断の仕方

- `hasScreenPermission` / `hasAnyScreenPermission`(`platform/auth/screen-permission.ts`)が判断します。付与された全ロールの権限を合わせて判断し、`admin` は全て可です。
- ログインしていなければ 401、権限が無ければ 403(`{ success: false, message: "この操作をする権限がありません" }`)です。`permission` の `message` で文言を変えられます。
- API のドキュメント(必要な権限・401・403)は、`permission` の宣言から自動で作られます。

## 新しい API を足すとき

1. ルーターの画面を `screenPermissions("resource")` で1回書き、API ごとに `permission.create` などの操作を指定します(`describeApiRoute`・`describeMutationRoute`・`describeDeleteRoute`・`describeCsvImportRoute` の `permission`)。`hasScreenPermission` を API ごとに直接呼ばず、403 の応答も自分で書きません。
2. 画面のボタンを同じ権限で出し分けます。
3. `routes/<業務>/screen-permission.test.ts` の一覧に1行足します(`test/support/screen-permission-map.ts` の `describeScreenPermissionMap` が、未ログインは 401、他の操作だけでは 403、権限があれば通ることを確かめます)。
4. 申請の種類を足すときは、`APPROVAL_TARGET_SCREENS`(`approval-permission.ts`)にも足します(`approval-permission.test.ts` で漏れを確かめます)。

## 関連するファイル

- 画面の定義: `src/constants/screens.ts`
- 判断と宣言: `src/platform/auth/screen-permission.ts`・`src/platform/openapi/describe-route.ts`
- 承認の変更申請: `src/routes/workflow/approvals/approval-permission.ts`
- 在庫の画面の権限: `src/routes/inventory/inventory-permissions.ts`
- 業務ごとのテスト: `src/routes/{admin,sales,purchase,inventory,master,progress}/screen-permission.test.ts`
- テストの共通部分: `test/support/screen-permission-map.ts`・`test/support/screen-permission.ts`(権限を持つ・持たないユーザーの作成)

### 4-2. ルーターの型(AppContext・ContextVariableMap)

- service などが受け取る Hono の `c` の型は、`platform/http/app-context.ts` の `AppContext`(Bindings のみ)にそろえます。`Context` を直接書きません。
- ルーターが `c.set` する変数の型は、`routes/context-variables.ts` の `ContextVariableMap` に宣言します(型だけの宣言。実行時の動きは変わりません)。

### 4-3. RequestScope(全 service へ渡す形)

- `platform/http/request-scope.ts` の `RequestScope` は、service が `c` の代わりに受け取る1リクエスト分の入れ物です。持つ値は次のとおりです。
  - `env`・`db`(業務DB)・`operatorId()`(操作者の社員番号。呼ばれた時に解決)・`readFormData()`(CSV 取込の multipart)
  - `session()`(`getSession` の結果。同じリクエストの中では1回だけ読み、使い回す)
  - `requestUrl`(リクエストの URL)・`requestHeader(name)`(リクエストのヘッダー)・`hasExecutionContext`・`waitUntil(promise)`
  - 監査ログ: `recordAudit`・`recordAuditNow`・`recordAuditsNow`(下の「監査ログの書き方」を参照)
- 全ての service が、RequestScope をコンストラクタで受け取ります(`new XService(repo, scope)`。単位・ロケーションを含めて統一)。
  メソッドは `scope` も `c` も引数に取らず、`this.scope` を使います。ルーターで1リクエストに1回だけ `createRequestScope(c, resolver)` を呼び、repo と一緒に service に渡します。
  resolver は `() => repo.getFallbackOperatorId(c)`、または `() => resolveOperatorEmployeeNumber(c, createDb(c.env.DB))` です(同じ動き)。
- 監査ログの書き方(内容は `logAuditEvent` / `writeAuditLogs` と同じ):
  - `this.scope.recordAudit(...)`: レスポンスの後に書く(`waitUntil`)。今までの `c.executionCtx.waitUntil(logAuditEvent(...))` と同じ。
  - `await this.scope.recordAuditNow(...)`: 書き終えてから戻る。今までの `await logAuditEvent(c, ...)` と同じ。
  - `await this.scope.recordAuditsNow(entries, force?)`: 複数件をまとめて書く。今までの `await writeAuditLogs(c, entries, force)` と同じ。
- `recordWritesForBatch(repo, db)` が唯一の形です。db は必須で、`repo.db` は読みません。
- 例外:
  - `StocksService` は db を直接受け取ります(c を使わない fromDb の経路から呼ばれるため)。
  - 独立した関数(支払・請求の承認の申請)は `createDb(c.env.DB)` を使います。
  - ワークフローの承認は、自分の db を渡します。
- service のメソッドは `c` を受け取りません。`c` が残るのは、次の4つの処理だけです(理由をコードのコメントに書きます)。
  - ログイン: `auth.service` の login・verifyLoginOtp、`auth-login`・`auth-login-otp`・`auth-login-failure`、`auth-session` の completeLogin。cookie を書く処理の順番(revocation・監査ログとの前後)を変えないため。
  - パスワード変更: cookie を書く処理と、取り消し・監査ログの順番を変えないため。
  - 商品(products)の importCsv: リクエストの本文を Content-Type で判定して直接読むため。
  - 承認の権限の解決(approval-permission): JSON の本文を直接読むため。
  - リポジトリの `getFallbackOperatorId(c)` は、ルーターの resolver としてだけ使います。
- 共用の定義は、全てのマスタと伝票にそろえています。
  - マスタ(`packages/shared/src/master/`): 品目・単価・品目構成・発注点・取引先・取引先担当者・納品先・倉庫・倉庫担当者・事業所・プロジェクト・勘定科目・仕訳ルール・ロケーション・単位。
  - 管理(`packages/shared/src/admin/`): 承認フロー・ロール・ユーザー。
  - 伝票(`packages/shared/src/sales/`・`purchase/`・`inventory/`): 見積・受注・売上・請求・入金・返金、購買申請・発注・仕入・支払・返金・単体支払、入庫・出庫・入荷指示・出荷指示、棚卸・廃棄・品質区分・返品・在庫・一時保管・倉庫間移動。
  - 数量の小数の決まりは `packages/shared/src/validation/quantity-decimals.ts` に移しました(backend の `platform/quantity` は再公開だけ)。
  - 次の共通の処理は `c` を受け取りません。
    - ワークフロー・通知・OTP・照合(reconciliation)の処理は、`scope`(RequestScope)を受け取ります。`ApplyApprovedParams` も `scope` を持ちます。
    - セッション(`session()`)・リクエストの URL・ヘッダーは RequestScope の値を使います。
    - 伝票番号・マスタコードの共通の関数(`resolveConfiguredDocumentId`・`getDocumentNumberFormatConfig`・`generateUniqueMasterCode` など)は、`env` を受け取ります(`platform/id/resolve-document-id.ts`・`resolve-master-id.ts`)。
- 共用の定義の書き方(部門・税区分・ロケーション・単位で同じ形):
  - `packages/shared/src/master/<name>.ts` に、入力(作成・更新)・1件の形(監査の項目を含む)・一覧・登録などの応答の定義を書きます(valibot)。
  - backend の `<name>.schema.ts` は shared から再公開するだけです(ルートの読み込み先を変えないため)。
  - ルートは `describe*` に `responseSchema`(一覧)・`successSchema`(応答の形が決まった書き込み)・`query`(一覧の検索条件・page/limit)を渡します。
  - frontend の `_types` は shared の定義から `v.InferOutput` で作り、コンポーネントの名前は変えません。`_test-support` の fixture は shared の定義で検査します。
  - 確かめ: `response-schema.test.ts` が実際の API の応答を shared の定義で検査します(`ENABLE_RESPONSE_VALIDATION` を有効にして実行)。
  - CSV の status 列の決まり(`platform/csv/csv-status.ts`):
    - 受け付ける値は、マスタごとに決めた集合だけです(単位・ロケーション・品目・品目構成・単価・プロジェクト・勘定科目・取引先・倉庫・事業所は active・temporary・suspended の3つ)。
    - 空欄(列なし含む)は、マスタの既定値にします。
    - 前後の空白を除き、小文字にしてから判定します(取引先は大文字の入力も受け付けます)。
    - 許可されていない値は、その行の誤りとして報告し、全件を書きません(全件か無しか)。
    - 誤りの文言は1種類です(`csvStatusErrorMessage`。「N行目: ステータスは active・temporary・suspended のいずれかを指定してください」)。
  - 承認機能が有効な時の CSV 取込:
    - 承認機能が有効でも取り込めます。行の状態は CSV の値によらず、伝票は下書き、マスタは仮(`temporary`)で入ります。申請は取り込んだ後に画面から行います。
    - 既にある行の上書きは、下書き(マスタは仮)の行だけ受け付けます。承認済みや承認申請中の行に当たると、その行をエラーにして全件を書きません。
    - マスタは、有効な行を編集すると仮になります。そのため、承認されたことが無く、変更・停止の申請も無い仮の行だけ上書きできます。
    - マスタの仮の行は、画面から新規(REGISTER)として申請します。
    - 在庫の5種(入庫・出庫・棚卸・廃棄・返品)は、画面からの登録と同じ処理で承認申請中として取り込み、伝票ごとに申請を作ります。
    - 入金消込・支払消込の取込は操作の取込のため、承認機能が有効な間は断ります。
  - 応答の確かめ: 登録・更新・削除・CSV 取込などの書き込みのルートは、応答の定義(`responseSchema`・`successSchema`)を持ちます。ファイルのダウンロード(JSON ではない応答)は対象外です。

## 5. 共通処理(platform)

| ディレクトリ | 内容 |
|---|---|
| `platform/auth` | セッション cookie の発行・検証(`get-session.ts`・`session-token.ts`)、パスワードのルールと初期パスワードの生成(`password-policy.ts`。会社設定 `password_*`。ルールの型・会社設定からの作成・説明は `packages/shared` の `shared/auth/password-policy` を再公開している)、パスワードのハッシュ(`crypto.ts`) |
| `platform/http` | エラークラス・エラー処理・ページング(`pagination.ts`)・並び替え(`sort.ts`)・日付範囲・レスポンスの型 |
| `platform/validation` | 入力チェックの共通部品(Valibot) |
| `platform/db` | Drizzle の DB 接続の作成(`createDb()`) |
| `platform/repository` | 検索条件の組み立て、大量の ID を分割して取得する処理、共通のクエリ |
| `platform/id` | 伝票番号・マスタコードの採番 |
| `platform/csv` | CSV の読み込み・書き出し |
| `platform/r2` | 添付ファイルの保存先キーの生成、旧バケットへのフォールバック、不要ファイルの削除 |
| `platform/kv` | 会社設定(`COMPANY_SETTINGS`)の読み込みとキャッシュ |
| `platform/audit` | 監査ログの記録(`log-audit-event.ts`・`audit-logger.ts`)、監査ログの有効判定(`audit-check.ts`) |
| `platform/mail` | メールの送信(`mailer.ts`)と、配信履歴ログの記録(`mail-logger.ts`) |
| `platform/notifications` | メール・Slack 通知を送信待ちの一覧(outbox)に登録。Slack の送信(`slack.ts`) |
| `platform/otp` | 取引先向けダウンロードの OTP の発行・検証 |
| `platform/report-templates` | 帳票テンプレートの変換。PDF の描画は共有パッケージ `packages/report-renderer`(`report-renderer/〇〇` で読み込む) |
| `platform/documents` | 帳票の既定値・ファイル名、赤伝(取消伝票) |
| `platform/journal` | 仕訳の作成・計上・訂正、勘定科目の解決 |
| `platform/refunds` | 返金のリポジトリ(販売・購買で共用していた `RefundsRepository` を移したもの) |
| `platform/inventory` | 在庫の引当 |
| `platform/firm-banking` | 全銀形式の振込ファイルの作成 |
| `packages/shared`(`shared/date/jst-date`) | 日本時間の日付(`todayJst`・`formatJstDate`・`addMonthsToDate`)。Worker は UTC で動くため、**「今日」や日時からの日付は必ずこれで作る**。Frontend と同じものを使う |
| `packages/shared`(`shared/id/master-types`) | 採番のマスタの種類の一覧(`MASTER_TYPES`)。Frontend の会社設定の画面と同じもの。伝票の種類の一覧は Frontend と内容が違うため共有していない(`platform/id/document-types.ts`) |
| `platform/tax` | 消費税の端数処理(会社設定 `tax_rounding_mode`)・保存時の合計の計算し直し・仕訳の明細への割り振り(5-2) |
| `platform/html` | HTML の無害化(お知らせ・画面説明などのリッチテキスト) |
| `platform/openapi` | API ドキュメント用のルート説明(`describe〇〇Route()`) |

### 5-1. 一覧 API の共通仕様

- **ページング**: `page`・`limit` を指定すると `{ data, pagination }` の形で返します。指定しないと、従来どおり配列で全件を返します(後方互換)。
- **並び替え**: `sortBy`・`sortOrder` で指定します。並び替えに使える列は、各 repository で許可したものだけです。
- **条件に合う全件の選択(select-all)**: 一括操作のために、主な一覧 API(承認タスク・受注・見積・売上・請求・発注・支払・出荷指示・入荷指示・出庫履歴・入庫履歴)には `GET <一覧のパス>/select-all` があります。一覧と同じ検索条件で絞り、`{ items }`(一覧と同じ項目)を返します。page・limit・sort は無視します。件数の上限は `BULK_SELECT_MAX`(1,000 件、`packages/shared/src/validation/bulk-select.ts`)で、超えると 400 と「条件を絞ってください」のメッセージを返します(CSV の上限と同じ考え方。上限+1 件まで読んで判定します)。参照は一覧と同じく、サーバーでは権限を確かめません。
- **状態の絞り込み**: マスタは `status`(`active` など)で絞り込めます。
- **候補検索・一括取得・読み取り照合(PERF-13。品目・取引先のマスタ)**: 件数が多いマスタを全件読まずに選ぶための API です。既存の項目・応答は変えず、以下を追加しました(一覧と同じ認可・`/:id` より前に登録)。
  - `GET /api/products?keyword=` … 品目コード・品目名・商品バーコードのどれかに含まれる(他の条件と AND)。`GET /api/partners?keyword=` … 取引先コード・取引先名に含まれる。
  - `GET /api/partners?types=CUSTOMER,BOTH` … 種別のカンマ区切り(IN)。`CUSTOMER`・`SUPPLIER`・`BOTH`・`PROSPECT` のみ(他は 400)。既存の `type` と併用すると AND。
  - `GET /api/products/by-ids?ids=A,B`・`GET /api/partners/by-ids?ids=A,B` … 一覧と同じ形の配列を返す(状態は問わない。存在しないコードは含まない。空・未指定は `[]`)。200件を超えると 400。
  - `GET /api/products/by-scan-code?code=X` … 商品バーコード → 品目コードの順で、有効(`active`)な品目1件を `{ product }` で返す。見つからない時は `{ product: null }`(200)。frontend の `matchProductByScanCode` と同じ順番。
  - 検索語の一致は `containsText`(`instr`・大文字小文字は区別しない)。`LIKE` は使いません。id の一括は `inJsonList`(バインド変数1個)で読みます。
- **PERF-15(ロケーション・ユーザーの候補検索・一括取得)**: 既存の項目・応答は変えず、以下を追加しました(一覧と同じ認可・`/:id` より前に登録)。
  - `GET /api/locations?keyword=` … ロケーションID・ロケーション名のどちらかに含まれる(他の条件と AND)。`GET /api/locations/by-ids?ids=A,B` … 一覧と同じ形の配列(状態は問わない。200件を超えると 400)。
  - `GET /api/users?keyword=` … 従業員番号・氏名のどちらかに含まれる。`GET /api/users/by-ids?ids=EMP1,EMP2` … キーは従業員番号(書類の担当者・作成者が持つ値と同じ)。一覧と同じ形の配列(状態は問わない。200件を超えると 400)。
  - ユーザー一覧の絞り込み(状態・従業員番号・氏名・メール・所属・権限)とページ分割は SQL で行います(以前は全件を読んで JS で絞っていました)。所属・権限は、ユーザーの所属・権限の行のどれかが条件に合えば一致し、所属と権限は別々に判定します。並び替えは同値の時、挿入順のままです。CSV の出力は従来どおり絞った全件を使います。

### 5-3. 複数の表への書き込み

D1 は、`db.batch()` でまとめた書き込みだけが、途中で失敗した時にまとめて取り消されます(トランザクションは使えません)。
1つの操作で複数の表に書き込む処理は、必ず1回の batch にします。

- リポジトリの中で完結する場合は `this.db.batch([...])` を使う。
- サービスで複数のリポジトリのメソッドを呼ぶ場合は `recordWritesForBatch`(`platform/repository/record-writes-for-batch.ts`)を使う。
  `recordWritesForBatch(repo, db)` の形だけを使う(db は必須)。
  `const tx = recordWritesForBatch(this.repo, this.db);` → `await tx.repo.〇〇()`(書き込みは記録だけされる)→ `await tx.commit();`。
  別のリポジトリの書き込みは `tx.include(repo)` で同じ batch に加える。承認の処理(`workflow-tasks-approval.service.ts`)も
  手番・申請と、アダプターの反映を1回の batch にしている。書き込み直後の再集計や R2 の後始末を含むアダプター(在庫・棚卸・受注・品目)は
  `requiresImmediateWrites` とし、先に対象へ反映してから手番・申請を書き込む(失敗した場合は承認待ちのまま残る)。
- 記録中は、書き込みの結果(`meta.changes`)を使えない。在庫の引当(`tryReserve`)は記録に含めない。
  在庫の減算は `decreaseQuantityOrFail`(足りない場合は SQL のエラーにして batch ごと取り消す)を使い、足りるかは書き込む前に読み取って確かめる。
- R2 のファイルを消す処理・メールは、書き込みが成功した後に行う。
- 1つの INSERT に複数行をまとめない(D1 は1つの文で使える値が100個まで)。1行ずつの INSERT を batch にする。
- 一覧の件数だけ ID を渡す読み取り(添付・名前・関連する伝票など)は、`inArray` ではなく `inJsonList`(`platform/repository/in-json-list.ts`)を使う。
  ID が何件でも、問い合わせは1回・使う値は1個になる(`inArray` は101件以上で失敗する)。1件ごとに問い合わせるループも作らない。
- 伝票を選ぶ画面は、常にページ単位で読む(新しい順に20件。番号・件名の検索は一覧 API の `keyword`)。
- 無料プランの D1 は、1リクエストの問い合わせが50回までです。CSV の取込など、行数に比例して問い合わせが増える処理は、参照をまとめて読み、書き込みを1回の batch にして、回数を行数によらず一定にします。行数の上限は、商談の CSV 取込の500行だけです。
- 受注の承認の申請・変更の申請で在庫の引当を伴う時は、引当を batch に含めないため、エラーの時に引当を解放します。
- 承認の申請を書き込んだ後は、必ず `finishApprovalSubmission`(`src/workflow-engine/finish-approval-submission.ts`)を呼びます。承認者への通知と、申請者自身が承認者の時の自動の承認を行います。
  - 承認が1段だけで申請者がその承認者の時は、申請を承認待ちで作り、通常の最終承認と同じ処理で承認・反映します。反映に失敗した時は承認待ちのまま残ります。
  - 1回のリクエストで何件も申請する処理(CSV の取込・一括出荷)は `autoApprove: false` を渡し、承認待ちのままにします(D1 の50回の上限のため)。
- 伝票の変更申請の間も、伝票の状態は `APPROVED` のままです。一覧・詳細の応答の `hasPendingUpdateRequest` で、承認待ちの変更申請があるかを返します。
- 画面は、一括処理を分けて API に送ります(一括メールは4件ずつ、一括承認・差戻しは1件ずつ、出荷指示・出庫の一括作成は受注ごと、在庫の CSV は伝票ごと)。API を直接呼んで大量の件数を送ると、上限を超えることがあります。
  問い合わせの回数が件数で増える処理も残っています(購買申請の CSV 取込は部署の数、進捗の既定担当は工程の数)。件数が少ない前提のため、そのままにしています。

### 5-2. 消費税の計算

- 端数処理は「1つの伝票(請求書)につき、税率ごとの合計に1回」。方法は会社設定の `tax_rounding_mode`(`floor` 切り捨て・`round` 四捨五入・`ceil` 切り上げ。初期値は切り捨て)。
- 計算は `packages/report-renderer/src/compute-tax-amounts.ts`(`roundTaxAmount`)に1つだけ置く。backend は `report-renderer/compute-tax-amounts` を読み込む。画面側の `frontend/app/_shared/tax-amounts.ts` は、この計算を読み込んで再公開するだけで、計算は持たない(`packages/shared` ではなく report-renderer に置いている理由は、帳票の描画と同じ計算を使うため)。
- **保存する合計(税込)・消費税は Backend が明細から計算する**。見積・受注・売上・仕入計上は `recalculateDocumentTotals`、発注・購買申請は `calcAmounts`、
  承認済みの伝票の変更申請は、承認時に各アダプターで計算し直す。画面の計算は表示用。
- 請求は、対象の売上の明細と手入力の明細の全てから、請求書として税率ごとに1回計算する(`billing-tax-lines.ts`。請求書 PDF の内訳も同じ)。
- 仕訳は、伝票の消費税を明細に割り振る(`allocateDocumentTaxToLines`)。明細の消費税の合計は、伝票に保存された消費税と必ず一致する。
- 伝票の `totalAmount` は税込、`taxAmount` は消費税(見積・受注・売上・仕入計上・発注・購買申請・請求で共通)。

### 5-4. 監査ログ(platform/audit)

- 監査ログには、操作者に加えて `ip_address`・`user_agent`・`request_method`・`request_path` を残します(migration は `drizzle/log/0003_odd_tarot.sql`)。
  これらを集めるのは `platform/audit/audit-request-info.ts` だけです。`request_path` はパスのみで、クエリ文字列は含みません。`user_agent` は書き込み時に長さを切り詰めます。
- 監査ログの書き込みに失敗した時は、同じ ID の監査ログを Cloudflare Queues(`my-erp-audit-log-retry`)に入れ、受け取る処理が最大10回までやり直します。それでも書けない時は dead letter queue(`my-erp-audit-log-failed`)に移し、内容を Workers Logs に出します。キューは `infra/terraform` で作ります。
- 監査ログの値のうち、password・token・secret などの名前の値は `[REDACTED]` にして記録します(`platform/audit/audit-redact.ts`)。振込の口座番号は、監査ログにそのまま記録します(決定)。
- 保存期間(メール・OTP の記録も対象):
  - 会社設定は3つあります(KV の `COMPANY_SETTINGS` に保存)。空欄は「無期限(消さない)」です。
    - `audit_log_retention_days`: 監査ログ(`audit_logs`)
    - `mail_log_retention_days`: メール送信の記録(`mail_delivery_logs`、DB_LOG)
    - `otp_log_retention_days`: OTP の記録(`otp_challenges`・`login_otp_challenges`、DB_OTP)
  - 毎日 `0 18 * * *`(日本時間 03:00)の Cron が `runScheduledLogRetentionPurge`(`platform/audit/log-retention-purge.ts`)を呼び、上の4つの表を別々に処理します。1つが失敗しても、他は続けて実行します。
  - 監査ログ: 期間より古い行を、行ごと削除します(`audit-log-purge.ts`)。
  - メール: 期間より古く、状態が `SUCCESS` か `FAILED` の行だけ削除します(`mail-log-purge.ts`)。`PENDING`・`PROCESSING` の行は、送信待ちの一覧(outbox)を兼ねているため、期間を過ぎても消しません。
  - OTP: 作成日時(`created_at`)が期間より古く、かつ有効期限(`expires_at`)も過ぎた行だけ削除します(`otp-log-purge.ts`)。有効期限内のチャレンジは消しません。
  - 共通の処理は `platform/audit/log-retention.ts` です。1回の実行で、表ごとに 500 件ずつ、最大 20 回までです。残りは翌日の実行で消えます。
  - 1行以上消した表だけ、削除の記録を監査ログに1行残します(`AUDIT_LOG_PURGE`・`MAIL_LOG_PURGE`・`OTP_LOG_PURGE`。表ごとに1行)。
  - 期間による削除の検索を速くするため、次の列に index を付けています(migration: DB_LOG `drizzle/log/0004_fancy_red_hulk.sql`、DB_OTP `drizzle/otp/0002_wonderful_jack_murdock.sql`)。
    `audit_logs.performed_at`・`mail_delivery_logs.performed_at`・`otp_challenges.created_at`・`login_otp_challenges.created_at`。

### 5-5. 送ったメールの本文の伏せ字

- 対象は、パスワード再設定のメール(category `password_reset`。URL の token を伏せる)と、帳票ダウンロードの確認コードのメール(見積・発注・受注・売上・請求・検収・入荷指示書・出荷指示書・納品書など9つの category。確認コードを伏せる)です。
  category の一覧と伏せ方は `platform/notifications/redact-sent-body.ts` に1つだけ置きます。ここに無い category の本文は変えません。
- 伏せるのは、最終状態(`SUCCESS`、または再送しない `FAILED`。固まった行の復旧を含む)にする UPDATE と**同じ文**です(`scheduled/process-notification-outbox.ts`)。
  送信の判断には使いません。送られるメールは登録された全文のままです。
- 伏せ字: 再設定の URL は `password-reset?token=(保存しません)` に、確認コードの行は `(確認コードは保存しません)` になります。
  確認コードの本文の並びが想定と違う場合は、中身が分からないため、本文全体を伏せ字にします。
- 帳票の確認コードの本文は、`buildDocumentOtpMailBody`(`document-otp.ts` の6件の呼び出し元が使う)で組み立てます。入荷指示書・出荷指示書・納品書は直接登録しているため、本文の並びで判定します。
- 送信待ちの間は伏せません(送信に全文が必要なため)。その間は、DB を直接読める人には再設定の URL や確認コードが見えます。
- この仕組みを入れる前に送った行の本文は書き換えていません。保存期間で消えるまで残ります。

### 5-6. 日付の決まり(日本時間)

- 「今日」・日時からの日付・CSV と PDF の日付は、`packages/shared` の `shared/date/jst-date`(`todayJst`・`formatJstDate`)で作ります。Worker は UTC で動くため、`toISOString().slice(0, 10)` で日付を作りません。
- 仕訳の期間の絞り込み(仕訳の未転記・会計への出力・画面)は、`platform/journal/journal-source-posted.ts` の `journalDateBounds` で日本時間の日付の境界を作ります。日時の列(入金・支払の日時など)も、同じ境界で絞ります。
- 消込日など、日時のまま扱う値は、表示・出力の時点で日本時間に直します。

## 6. 承認ワークフロー(workflow-engine)

```text
workflow-engine/
├─ engine.ts            承認の共通エンジン(申請の登録、承認フローの選択、承認者の決定、承認・差戻し)
├─ notifier.ts          承認依頼・結果の通知
├─ settings.ts          承認機能の有効/無効の判定
└─ target-adapters/     対象ごとの処理(承認が確定したときの反映、金額の取得、プレビュー)
   ├─ registry.ts       対象の種類(targetType)→ アダプターの対応表
   └─ *.adapter.ts      取引先・商品・見積・受注・発注・仕入・在庫などのアダプター
```

- 共通エンジンは、対象の種類(`targetType`)を知りません。
- 新しいマスタや伝票を承認の対象にするときは、アダプターを1つ追加して `registry.ts` に登録します。`engine.ts` は変更しません。

- マスタの変更・停止の申請が差戻し・取下げになると、行は申請の前の状態(有効または停止)に戻します。画面は申請の内容に申請前の状態を入れ、無い時(古い申請)は有効に戻します。新規の申請(仮の行)は仮のまま、別の申請に置き換わった時は戻しません。
- 一括の承認・差戻しは、単体の処理を1件ずつ繰り返します。1件ごとに1回の batch で書くため、途中で失敗しても、処理済みの件は確定し、失敗した件から後は未処理のままです(5-3)。

## 7. データベース(Drizzle ORM)

- テーブル定義は `src/db/` にあり、DB ごとにファイルが分かれています([全体設計の3-1](overview.md#3-1-d1データベース))。
- migration は `drizzle-kit generate` で `drizzle/{DB名}/` に作ります(README の9章)。**既存の migration は変更・削除しません**。
- 機能のコードでは `createDb(c.env.DB)` で接続を作り、repository の中でクエリを書きます。
- テーブルと項目の詳細は、[DB 構造](../database/README.md)(ER 図・項目の説明、スキーマから自動生成)を参照してください。

## 8. テスト

- Vitest を、Cloudflare Workers と同じ実行環境(`@cloudflare/vitest-pool-workers`)で動かします。
- テスト用の D1 はメモリ上に作られ、`test/apply-migrations.ts` が全 DB の migration を適用してから始まります。
- `vitest.config.ts` でテスト用のバインディング(D1・R2・KV・秘密の値)を定義しています。`wrangler.jsonc` は読みません。
- 実行方法は README の9章を参照してください。
- 開発時の応答の確かめ(`ENABLE_RESPONSE_VALIDATION`): `packages/backend/.dev.vars` に `ENABLE_RESPONSE_VALIDATION="true"` を書いた時だけ、`describe〇〇Route()` で `responseSchema` / `successSchema` を宣言したルートの 2xx の JSON 応答を検査します。合わない場合は 500 を返します(`platform/openapi/describe-route.ts`)。
  ローカルの `.dev.vars` だけで使い、Staging・本番には設定しません。書き込みの応答は、`successSchema` を明示したものだけ検査します。

## 9. 命名のルール

| 対象 | ルール | 例 |
|---|---|---|
| ルーター | `{機能}/index.ts` | `routes/master/products/index.ts` |
| Service | `{機能}.service.ts`(役割で分ける場合は `{機能}-{役割}.service.ts`) | `products.service.ts`、`quote-pdf.service.ts` |
| Repository | `{機能}.repository.ts` | `products.repository.ts` |
| 入力チェック | `{機能}.schema.ts` | `products.schema.ts` |
| 承認アダプター | `{対象}.adapter.ts` | `partners.adapter.ts` |
| platform の関数 | 動詞+目的語のケバブケースのファイル名、名前付き export | `generate-attachment-key.ts` |
| ルーターの公開名 | キャメルケース(URL はケバブケースに自動変換) | `companySettings` → `/api/company-settings` |

既存のコードには、このルールから外れた名前も残っています。一括での名前変更はせず、新しく作るファイル・手を入れるファイルから揃えます。

### 9-1. API の形(URL・項目名)

全ての機能で次の形にそろえています。新しく作る API もこの形にします。

| 操作 | 形 | 例 |
|---|---|---|
| 一覧 | `GET /api/{機能}`(`page`・`limit` を指定すると `{data, pagination}`、指定しなければ配列) | `GET /api/sales-deals?page=1&limit=50` |
| 登録 | `POST /api/{機能}/register` | `POST /api/stock-receipts/register` |
| 更新・削除 | `PUT` / `DELETE /api/{機能}/:id` | `PUT /api/stock-receipts/SR-1` |
| CSVダウンロード | `GET /api/{機能}/csv-download` | `GET /api/tax-categories/csv-download` |
| CSVインポート | `POST /api/{機能}/bulk-register`(`multipart/form-data` の `file`) | `POST /api/units/bulk-register` |
| 期間の検索条件 | `startDate`・`endDate`(`YYYY-MM-DD`) | `GET /api/stock-shipments?startDate=2026-09-01&endDate=2026-09-30` |

- 1件の帳票を作る操作は `POST /api/{機能}/:id/generate-pdf`、1件の帳票の CSV は `GET /api/{機能}/:id/csv` です。
- 例外: 消費税マスタの更新は、コードを URL に含めない `PUT /api/tax-categories`(本文の `code` で対象を決める)です。

## 10. 分析

- 分析の API は `/api/analytics`(`routes/analytics/index.ts` で画面ごとのルーターをつなぐ)、在庫の月次の締めは `/api/inventory-cost-closing`(`routes/admin/inventory-cost-closing/`)です。分析は画面ごとにフォルダを分けます(売上・見積・受注・購買申請・発注・仕入・入荷・出荷・伝票の抽出・残高・在庫・品目の分類)。
- 集計は SQL で行います(D1 の GROUP BY・ウィンドウ関数)。明細を Worker の JS で回すと、無料プランの CPU 時間の上限(1リクエスト 10 ms)を超えるおそれがあるためです。結果の行だけを JS で組み立てます。
- 集計の共通の部品は `routes/analytics/sales/sales-aggregation.ts` に1か所だけあります(符号の決め方・日本時間の期間の範囲・集計の単位の GROUP BY と名前の JOIN)。集計の単位と日付の範囲は、見積・受注・購買申請・発注・売上・仕入・入荷・出荷の集計が同じ部品を使います。符号の決め方は、売上・仕入・在庫(ABC・評価)の分析と在庫の月次の締めが同じ部品を使います(見積・受注・購買申請・発注・入荷・出荷は符号を使いません)。部門の単位は、担当者の所属部門が既定です。購買申請は伝票の部門(申請部署)を使うため、`AnalyticsGroupingColumns.departmentSurrogateId` を渡します。符号の決め方を変える時は、この部品を直します。
- D1 は1リクエストの文の数に上限(batch は 50 文)があるため、次のようにします。
  - 在庫の月次の締めの締め直しは、一度に 12 か月までを計算します(1か月に 3 文 + 初回の自動の単価 1 文)。続きがあれば `nextMonth` を返し、画面が続きを繰り返し呼びます。
  - 期首の単価の CSV の取込は、500 行ずつの文に分けます(json_each を使う1文の中に行をまとめる)。
- 分析のために DB に索引を追加しています(マイグレーションで作成)。
  - `orders(status, order_date)`・`order_items(order_id)`
  - `sales_orders(status, order_date)`・`sales_order_items(sales_order_id)`
  - `sales_invoices(status, invoice_date)`・`sales_invoice_items(sales_invoice_id)`・`sales_invoice_items(item_id)`
  - `purchase_recognitions(status, recognition_date)`・`purchase_recognition_items(purchase_recognition_id)`・`purchase_recognition_items(item_id)`
  - `billing_headers(billing_date)`・`billing_items(billing_header_id)`
  - `stock_transactions(item_id, created_at)`
  - `analysis_item_category_items(item_id)`・`item_monthly_costs(item_id, month)`
- メニューの見出し(カテゴリ)の唯一の定義は `packages/shared/src/admin/menu-categories.ts` です(`MENU_CATEGORIES` の並び順がメニューの表示順になります)。backend の画面マスタ(`constants/screens.ts` の `category`)・権限の応答・frontend のメニューは、ここを参照します。カテゴリを足す時は、この配列に1件足します。
- ファイル名の注意: TypeScript のファイル名を `*.sql.ts` にしないでください。Wrangler は `.sql` の拡張子を文字列のモジュールとして扱うため、SQL の部品を置いた TypeScript のファイルとして読み込まれません(`due-date.sql.ts` を改名した経緯があります)。SQL の部品のファイルは `due-date-sql.ts` のように名前を付けます。
