# 全体設計

販売管理システム全体の構成・データの流れ・設計ルールをまとめます。
各パッケージの詳しい構造は [バックエンドの構造](backend.md)・[フロントエンドの構造](frontend.md) を参照してください。
構築・デプロイの手順はプロジェクトルートの [README.md](../../README.md) にあります。

## 1. システム構成

```text
ブラウザ
  │  画面(静的ファイル)の取得、/api/* の呼び出し(同じURL・cookie付き)
  ▼
Frontend Worker  (packages/frontend)                        ← 公開(外部からアクセスできるのはここだけ)
  │  - 画面: Next.js を静的ファイルに書き出したもの(Workers Assets で配信)
  │  - proxy.ts: ログイン状態の確認、ページのアクセス制御、/api/* の転送
  │  - 転送時に API_KEY を X-API-KEY ヘッダーとして付与(ブラウザには出さない)
  │
  │  Service Binding(env.BACKEND。Worker 同士の直接接続で、URL は使わない)
  ▼
Backend Worker  (packages/backend)                          ← 非公開(workers_dev: false)
  │  - API: Hono。/api/{機能名} に機能ごとのルーターを自動で割り当てる
  │  - CORS・API キーの確認 → 各機能の処理 → Drizzle ORM で DB へ
  │  - Cron(1分ごと): メール・Slack 通知の送信、帳票テンプレートの変換
  ▼
D1(データベース) / R2(ファイル) / KV(設定・キャッシュ) / Secrets Store(秘密の値)
```

| 構成要素 | 場所 | 技術 |
|---|---|---|
| 画面 | `packages/frontend/app` | Next.js 16(`output: "export"` で静的ファイルに書き出す)/ React 19 / Tailwind CSS 4 |
| Frontend Worker | `packages/frontend/proxy.ts` | Cloudflare Workers(Workers Assets で画面を配信) |
| Backend Worker | `packages/backend/src` | Cloudflare Workers / Hono / Drizzle ORM / Valibot |
| データ | D1・R2・KV・Secrets Store | Cloudflare のサービス |
| インフラ定義 | `infra/terraform` | Terraform(D1・R2・KV の作成のみ) |
| 共有パッケージ | `packages/report-renderer`・`packages/shared` | npm workspaces(Backend・Frontend から `"<名前>": "0.1.0"` で参照) |

- `packages/report-renderer` は帳票の PDF の描画(Backend と Frontend の両方で使う)。帳票のための共有は、今後もここに置きます。
- `packages/shared` は、Backend と Frontend で同じ意味・同じ仕様の小さな処理を1つにまとめる場所です(日本時間の日付・パスワードのルールの説明・マスタの種類の一覧)。DB・Hono・React には依存しません。読み込みは `shared/date/jst-date` のように書きます(詳しくは各パッケージの章)。

- Frontend と Backend は**別々の Worker** です。責務を統合しません(CLAUDE.md #17)。
- デプロイは **Backend → Frontend の順**です(Frontend が Backend に直接つながるため)。
- Cloudflare の無料プランで動く構成にしています。
  - 帳票の PDF はブラウザで生成します(Backend で作ると、無料プランの CPU 時間の上限(1リクエスト 10 ms)を超えるため)。
  - 有料プラン(Workers Paid)にはしない方針です。D1 の1リクエストの問い合わせ回数(50回)の上限にも収まるように、処理を組んでいます。
  - パスワードの照合(PBKDF2 10万回)は、安全のための回数のため減らせません。

## 2. リクエストの流れ

### 2-1. 画面の表示

1. ブラウザが Frontend Worker にページを要求します。
2. `proxy.ts` がセッション cookie(`session_token`)を確認します。
   - ログインしていない場合: 公開ページ(ログイン画面、初期設定画面、取引先向けの OTP ダウンロード画面など)以外は `/login` に移動します。
   - `/admin` 配下は、ロールが `admin` でなければ `/dashboard?error=unauthorized` に移動します。
3. Workers Assets から静的ファイル(HTML・JS・CSS)を返します。
4. 画面の中では、`PermissionGuard` がユーザーの画面権限を確認し、権限が無い画面は「アクセスできません」と表示します。

### 2-2. API の呼び出し

1. 画面の JavaScript が、同じ URL の `/api/...` を呼びます(cookie は自動で送られます)。
2. `proxy.ts` が次を確認します。
   - ログイン不要の API(ログイン、初期設定、パスワード再設定、OTP ダウンロード)以外は、有効なセッション cookie が必要です。無ければ 401 を返します。
3. `proxy.ts` が `X-API-KEY` ヘッダーを付けて、Service Binding で Backend Worker に転送します。
4. Backend の `src/index.ts` が CORS と `X-API-KEY` を確認し、該当する機能のルーターに渡します。
5. 各機能が処理して、JSON(または PDF・CSV など)を返します。

## 3. Cloudflare のリソース

### 3-1. D1(データベース)

性格の違うデータを別々のデータベースに分けています。

| バインディング | 本番のデータベース名 | 内容 | スキーマ定義 | migration |
|---|---|---|---|---|
| `DB` | `my-erp-db` | 業務データ(マスタ・伝票・在庫・承認・ユーザーなど) | `src/db/schema.ts`(`schemas/*`) | `drizzle/main` |
| `DB_LOG` | `my-erp-log-db` | 監査ログ | `src/db/audit-schema.ts` | `drizzle/log` |
| `DB_OTP` | `my-erp-otp-db` | 取引先向けダウンロードの OTP | `src/db/otp-schema.ts` | `drizzle/otp` |
| `DB_JOURNAL` | `my-erp-journal-db` | 仕訳データ | `src/db/journal-schema.ts` | `drizzle/journal` |
| `DB_DEALS` | `my-erp-deals-db` | 商談(営業活動) | `src/db/deals-schema.ts` | `drizzle/deals` |
| `DB_UI` | `my-erp-ui-db` | お知らせ・画面説明・ユーザーの表示設定 | `src/db/ui-schema.ts` | `drizzle/ui` |

> Staging では、無料プランの上限(1アカウント10個)のため、`DB` 以外の5つを1つの物理データベース(`my-erp-shared-db-staging`)にまとめています。
> アプリのコードはバインディング名で使い分けるので、この違いを意識する必要はありません。

テーブルと項目の詳細(ER 図・項目の説明)は、[DB 構造](../database/README.md) を参照してください。

### 3-2. R2(ファイル)

| バインディング | 本番のバケット名 | 内容 |
|---|---|---|
| `SYSTEM_BUCKET` | `system` | 帳票用のフォント・ロゴ・印影、帳票テンプレートなどシステム共通のファイル |
| `QUATES_BUCKET` | `my-erp-quates-attachments` | 見積の添付・見積書PDF(受注・売上・請求・仕入の旧ファイルの置き場も兼ねる) |
| `SALES_ORDERS_BUCKET` | `my-erp-sales-orders-attachments` | 受注の添付・注文請書PDF |
| `SALES_INVOICES_BUCKET` | `my-erp-sales-invoices-attachments` | 売上の添付・売上関連書類PDF |
| `BILLING_BUCKET` | `my-erp-billing-attachments` | 請求書PDF |
| `PURCHASE_REQUISITIONS_BUCKET` | `my-erp-purchase-requisitions-attachments` | 購買申請の添付 |
| `PURCHASE_ORDERS_BUCKET` | `my-erp-purchase-orders-attachments` | 発注書PDF・添付 |
| `PURCHASE_RECOGNITIONS_BUCKET` | `my-erp-purchase-recognitions-attachments` | 仕入の添付・仕入計上書PDF |
| `ACCEPTANCE_INSPECTIONS_BUCKET` | `my-erp-acceptance-inspections-attachments` | 検収書PDF |
| `DELIVERY_NOTES_BUCKET` | `my-erp-delivery-notes-attachments` | 納品書PDF |
| `SHIPMENT_INSTRUCTIONS_BUCKET` | `my-erp-shipment-instructions-attachments` | 出荷指示書PDF(外部倉庫向け) |
| `RECEIPT_INSTRUCTIONS_BUCKET` | `my-erp-receipt-instructions-attachments` | 入荷指示書PDF(外部倉庫向け) |
| `PRODUCTS_BUCKET` | `my-erp-products-attachments` | 商品マスタの添付 |
| `PARTNERS_BUCKET` | `my-erp-partners-attachments` | 取引先マスタの添付 |
| `WAREHOUSES_BUCKET` | `my-erp-warehouses-attachments` | 倉庫マスタの添付 |
| `DEALS_BUCKET` | `my-erp-deals-attachments` | 商談の添付 |

- Staging のバケット名は、末尾に `-staging` が付きます(例: `system-staging`)。
- 機能別のバケットに分ける前のファイルは旧バケット(`QUATES_BUCKET`・`SYSTEM_BUCKET`)に残っています。読み取りは「新しいバケット → 旧バケット」の順に探します(`platform/r2/bucket-with-fallback.ts`)。

### 3-3. KV(設定・キャッシュ)

| バインディング | 内容 |
|---|---|
| `COMPANY_SETTINGS` | 会社・システム設定(`config` キーの JSON。監査ログ・承認機能の有効/無効など)、パスワード再設定の一時トークンなど |
| `KV_PERMISSIONS` | ロールごとの画面権限のキャッシュ(`role_permissions:{roleId}`) |

### 3-4. 秘密の値

| 名前 | 使う Worker | 保存場所 | 内容 |
|---|---|---|---|
| `API_KEY` | Frontend・Backend | Secrets Store | Frontend から Backend を呼ぶときの認証キー |
| `SESSION_SECRET` | Frontend・Backend | Secrets Store | ログインセッション(cookie)の署名キー |
| `TURNSTILE_SECRET_KEY` | Frontend | Secrets Store | Turnstile(ボット対策)の確認(Siteverify)に使う秘密の値。無い時・値が読めない時は、ログインなど確認が必要な API を 500 で止める(Staging では設定済み。ローカルでも README の手順でテスト用の値を登録する) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Frontend(ビルド時) | ビルドの環境変数 | Turnstile のサイトキー(公開してよい値)。無い時は確認欄を出さない。秘密の値と必ず両方そろえて設定する |
| `SETUP_TOKEN` | Backend | Secrets Store | 初期管理者を作成するときに入力するトークン |
| `FRONTEND_URL` | Backend | Worker の Secret | Frontend の URL(CORS で許可する接続元) |
| `FRONTEND_BASE_URL` | Backend | Worker の Secret | Frontend の URL(通知メール内のリンク) |
| `ENABLE_API_DOCS` | Backend | ローカルの `.dev.vars` のみ | `true` の時だけ API ドキュメントを表示する(開発環境専用) |

Secrets Store はアカウントに1つだけで、Staging は名前の末尾に `_STAGING` を付けて区別します。

## 4. 認証と認可

### 4-1. ログインとセッション

- ログインすると、Backend が署名付きのセッション cookie(`session_token`、有効期間24時間)を発行します(`platform/auth/session-token.ts`・`get-session.ts`)。
- cookie の中身は、ユーザーID・名前・ロール・部署名・会社名・有効期限を HMAC-SHA256 で署名したものです。署名キーは `SESSION_SECRET` です。
- Frontend(`proxy.ts`)と Backend は、同じ `SESSION_SECRET` でこの cookie を検証します。
- ユーザーが1人もいない間だけ、初期設定用の API(`/api/users/count`・`/api/users/setup-admin`)を API キー無しで使えます。初期管理者の作成には `SETUP_TOKEN` が必要です。

### 4-2. 権限(画面権限)

- 権限は「ロール」ごとに、画面(`resource`)と操作(一覧・登録・更新・削除など)の組み合わせで設定します(管理画面の「画面・権限マスタ」)。
- 画面の定義は `packages/backend/src/constants/screens.ts` の `SCREEN_MASTER` です。ここに登録された画面が、メニューと権限設定の対象になります。
- ログイン後、画面は `/api/auth/profile`(ユーザーと権限)と `/api/permissions/screens`(画面一覧)を取得し、メニューの表示と `PermissionGuard` による画面の表示可否に使います。
- ロール `admin`(システム管理者)は、すべての画面を使えます。

> **Backend での権限の確認**
> 書き込みの API(登録・更新・削除)は、画面の権限を Backend でも確かめます(読み取りは画面の表示制御だけ)。
> 操作ごとの割り当て・対象外の API・書き方は [Backend の設計](backend.md#業務-api-の権限画面の権限で確かめる) を参照してください。

### 4-3. Backend の公開範囲

Backend Worker は公開していません(`workers_dev: false`・`preview_urls: false`)。
外部からは Frontend Worker 経由でしか届かず、さらに `X-API-KEY` とセッションの確認を通る必要があります。

### 4-4. ログイン前の回数の制限と Turnstile

- 回数の制限(Workers Rate Limiting・`proxy.ts`): ログイン・OTP の確認などは 10 回/60 秒、OTP の再送・パスワード再設定の依頼・初期管理者の登録などは 5 回/60 秒(IP ごと。数えるのは Cloudflare の場所ごと)。超えると 429 を返します。
- Turnstile: ログイン・パスワード再設定・初期管理者の登録の画面に確認欄を出し、送信時の token を Frontend Worker が Siteverify で確かめます。ウィジェットは Terraform では作らず、wrangler コマンド(またはダッシュボード)で作ります。秘密の値を含むため tfstate に入れない方針です(手順は [反映の手順](../development/release.md) の 3-6)。
- 設定が無い時の動き: 回数の制限は、binding が無ければ制限しません(ローカル開発・テスト用)。Turnstile は、秘密の値の binding が無い時・値が読めない時は、確認が必要な API を 500 で止め、Backend へ転送しません(fail closed)。サイトキーが無い時は確認欄を出さず、確認の token も付かないため、秘密の値があるサーバーでは 403 になります。有効化の手順は [反映の手順](../development/release.md) の 3-4・3-6 を参照してください。

## 5. 主な仕組み

### 5-1. 承認ワークフロー

- 伝票・マスタの登録や変更は、承認機能を有効にすると「申請 → 承認(多段) → 確定」の流れになります。機能ごとに有効/無効を切り替えられます(会社・システム設定)。
- 承認の経路は「承認フロー」マスタで決まります。申請の種類と金額の範囲で候補を絞り、任意の条件項目(`matchField`/`matchValue`)が一致するフローを優先して選びます。
- 各段の承認者は、承認フローに設定したロールと、申請者(または申請時に選んだ申請部署)の部署から決まります。ユーザーを選んで経路を事前に確認することもできます(承認フロー画面の申請経路プレビュー)。
- 汎用の承認エンジン(`workflow-engine/engine.ts`)は対象の種類を知りません。承認が確定したときに実際のテーブルへどう反映するかは、対象ごとの「アダプター」(`workflow-engine/target-adapters/*.adapter.ts`)が担当します。

### 5-2. 帳票(PDF)とメール

- 見積書・注文請書・納品書・請求書・発注書・検収書などの PDF は、**ブラウザで生成します**(Backend で作ると無料プランの CPU 時間の上限を超えるため)。
  1. 画面が `GET /api/<帳票>/:id/pdf-source` で PDF を作るためのデータを受け取ります(Backend は伝票・会社設定・Excel テンプレートのレイアウトを組み立てるだけ)。
  2. フォント・ロゴ・印影を `GET /api/report-assets/font・logo・seal` で受け取ります(R2 の `SYSTEM_BUCKET` のまま流す。ブラウザの Cache Storage に保存し、ETag で変わっていないかを確かめる)。
  3. 描画のコードは共有パッケージ `packages/report-renderer`(pdf-lib)で、Backend と Frontend の両方から npm workspaces で参照しています(`"report-renderer": "0.1.0"`)。
  4. 画面が `POST /api/<帳票>/:id/pdf` で PDF を送り、Backend は検証(PDF か・5MB 以下・発行できる状態・画面の更新権限)して R2 に保存し、記録・監査ログを残します。受け取った PDF の SHA-256・大きさ・送った人は、監査ログ(`UPLOAD_BROWSER_PDF`)に残します。改ざんを防ぐものではなく、後から突き合わせるための記録です(監査ログが OFF の時は残りません)。
     - 更新権限のある人(またはそのアカウントを乗っ取った人)は、中身を書き換えた PDF を正式な帳票として保存・送付できます。重要な帳票だけ Backend で作る形は、無料プランの CPU 時間の上限で使えないため採らず、本番ではログイン時の確認コード(OTP)を ON にして乗っ取りを防ぐことを推奨します(README 6-10。2026-12-16 決定。想定はアカウントの乗っ取りまで)。
- メール送信の時に PDF が無ければ、Backend は「先に PDF を発行してください」を返し、画面がブラウザで PDF を発行してから送り直します。納品書も、出庫の確定の時には自動で作りません(出荷の画面の「納品書PDFを作成」で発行する)。
- 帳票テンプレートは Excel(xlsx)でアップロードでき、Cron で変換されます(`scheduled/process-report-template-compiles.ts`)。
- 取引先へのメール送信やダウンロードは、OTP(使い捨ての確認コード)付きのリンクで行えます。
- メール・Slack の通知は、いったん送信待ちの一覧(outbox)に入れ、Cron(1分ごと)がまとめて送ります(`scheduled/process-notification-outbox.ts`)。

### 5-3. 仕訳の連携

売上・仕入・入金・支払などの伝票から、仕訳ルールに従って仕訳データ(`DB_JOURNAL`)を作成し、会計ソフト向けの形式で出力できます(`platform/journal/`)。

### 5-4. 監査ログ

登録・更新・削除などの操作は、監査ログ(`DB_LOG`)に記録されます(`platform/audit/log-audit-event.ts`)。記録の有効/無効は会社・システム設定で切り替えます。

### 5-5. 業務の決まり

伝票・マスタの業務上の決まりです。実装の場所は [Backend の設計](backend.md) を参照してください。

**取引先・数量・削除**

- 見積・受注・売上・発注・仕入・購買申請は、登録・修正(下書きの保存を含む)と変更の申請で取引先が必要です(空なら 400)。CSV 取込では、発注は取引先が空の行があるとファイル全体を 400 で止めます。見積・受注・売上・請求・仕入・購買申請は、取引先が空の伝票を飛ばして完了メッセージで知らせます(購買申請は部署が空の伝票も)。DB の列は、発注と購買申請だけ空を許します。
- 数量(数量・引当数・在庫数など)は小数3桁で扱います。入力は小数3桁までで、4桁以上は 400 です。足し引き・合計の結果は、比べる前に小数3桁に丸めます(0.1 + 0.2 のような誤差で「残数が0にならない」を防ぐため)。DB の列は実数(real)のままです。
- 伝票は物理削除します(監査ログと承認の記録は残ります)。削除の前に、後の伝票(受注から売上・請求、発注から仕入・支払、入出庫、返品・値引・赤伝など)とのつながりを確かめ、つながりがあれば理由を添えて 400 で止めます。
- 売上・仕入で仕訳を作ったものは削除できません。赤伝(訂正)で直すよう案内して 400 で止めます。

**前受・前払**

- 受注に「前受」、発注に「前払」の取引区分を付けます(区分は「通常」と「前受・前払」)。
- 前受の受注は、受注の全額の前受請求書(適格請求書)を1つ作ります。金額は受注の全額で固定し、一部だけの請求は作りません(手付金の請求は範囲外)。前払の発注は、発注の全額の前払の支払を1つ作ります。
- 前受済・前払済は、前受請求・前払の支払の消込がすべて完了した時に自動で付きます(日付は最後の入金・支払の日)。承認待ちの消込は数えません。消込の取消や返金で完了でなくなると外れます。手で付ける印はありません。
- 前受の受注は、前受済になるまで出荷指示・出庫・直送完了・売上を断ります。前払の発注は、前払済になるまで仕入を断ります(入荷は警告のみ)。返品・値引・赤伝は止めません。
- 前受済みの受注の売上は、請求の対象にしません(前受請求書で請求済みとして扱います)。
- 前受請求・前払の支払を作った後は、受注・発注の金額(合計・消費税)と取引区分を変えられません。変えるには、入金・支払の前に前受請求・前払の支払を削除します。
- 仕訳: 前受請求への入金と前払の支払の消込は、区分「前受請求・前払の支払」の仕訳ルールの組で仕訳します。前受請求・前払の支払を作った受注・発注は、受注・発注の「前受」「前払」の仕訳の対象にしません(二重計上を防ぐため)。
- 前受請求・前払の支払の返金は、受け取った(支払った)額までです。元の受注で売上、元の発注で仕入を作った後は、消込の取消と返金ができません(前受金・前渡金を充当済みのため)。

**入金・支払の記録(消込・差額・単体・返金)**

- 消込済みは、消込額が請求・支払の合計と等しい時です。消込額は、入金(支払)に差額を足し、返金を引いて計算します。合計がマイナスの請求・支払は、返金で消込済みになります(0円では完了しません)。
- 入金・支払の不足や過剰は、差額として理由(振込手数料・値引・その他)を付けて消込に含められます。差額は税込で、理由ごとの勘定と税区分(仕訳ルール)から消費税を分けて仕訳します。残りが後で入る時は、一部消込のままにします。
- 過入金は単体入金(仮受金)、過払いは単体支払(仮払金)として残します。
- 単体入金・単体支払は、何の入金・支払かまだ決まっていないものの記録です。登録時に仮受金・仮払金の仕訳を起こします。請求・支払へ紐づけた時に、振替の仕訳(仮受金 / 売掛金、買掛金 / 仮払金)を起こします。紐づけの仕訳を起こした後は、紐づけを解除できません。返金がある単体入金・単体支払は削除できません。
- 返金は、得意先へ(前受金・仮受金・売掛金の返金)と、仕入先から(前渡金・仮払金・買掛金の返金)を記録します。元の伝票(単体入金・単体支払・合計がマイナスの請求・支払)とつなぎます。売上・仕入を伴う返金は、先に返品・赤伝で戻してから記録します。
- 承認は、請求側(入金消込・単体入金の紐づけの解除・得意先への返金)は「入金の承認」、支払側(支払消込・仕入先からの返金)は「支払消込の承認」に従います。

**消込の取消(誤入力の訂正)**

- 入金消込と支払消込は取り消せます。支払の削除は下書きの時だけです。
- 既に仕訳にした消込は取り消せません(反対仕訳で戻してから取り消します)。
- 承認機能が有効な時、取消は承認の申請になります。承認されるまでは取消申請中として消込額に数えます。承認機能が無効な時は、すぐに取り消します。
- 単体入金から作った消込は、請求の画面からは取り消せません(単体入金の紐づけの解除で戻します)。

**分析(集計の決まり)**

- 分析は、承認済み(APPROVED)の伝票を数えます。見積だけは承認済みと失注(LOST)を数えます(失注にした時に過去の見積の実績が減らないようにするため)。期間は、見積日・受注日・発注日・売上日・仕入日・入荷日・出荷日(日本時間の日付)で決めます。購買申請は申請日(登録日時の日本時間の日付)で決めます。
- 売上・仕入の金額・数量の符号は、次のように決めます(売上・仕入の分析、在庫の分析の ABC・評価、在庫の月次の締めで共通)。

| 伝票の種類 | 金額 | 数量 |
|---|---|---|
| 通常(売上 SALE・仕入 PURCHASE) | 保存された値のまま | 保存された値のまま。ただし金額が負の明細(通常の伝票の中の値引の行)は 0 |
| 返品(RETURN)・訂正(CORRECTION) | 金額の大きさの分だけマイナス | 数量の大きさの分だけマイナス |
| 値引(DISCOUNT) | 金額の大きさの分だけマイナス | 0(品物は動かない) |

- 見積・受注・発注は符号の処理をせず、明細の金額・数量を保存された値のまま足します。購買申請は符号の処理をせず、金額は数量 × 見積単価(税抜)、部門は申請部署(申請者の所属部門ではない)で数えます。入荷・出荷は、確定した明細の数量だけを数えます(金額は持ちません)。
- 粗利の原価は、同じ期間の承認済みの仕入から品目ごとに求めた平均単価に、売上の数量を掛けて求めます。同じ期間に仕入の無い品目の売上は原価不明として粗利から外します。
- 売掛・買掛の期日は、取引先の決済条件(締め日・支払月・支払日)から求めます。売掛は請求日を締め日とみなして締め月を決めます(締め日は使いません)。買掛は仕入日と締め日で締め月を決めます。支払日が無い時は期日未設定です。
- 売掛・買掛の残高(`GET /api/analytics/balances`)は SQL で集計します。売掛は発行済み(ISSUED)の請求だけを対象にし、下書き・承認申請中・承認済み(未発行)の請求の売上は未請求の売上に入れます。基準日(asOf)の時点の残は、後から記録した入金・返金・単体入金の紐づけ・支払を戻して求めます(両方の日付が基準日より後のものだけ。基準日が今日なら今の値と同じ)。承認日時は見ません。
- 品目の分類は、分析の集計にだけ使う分類です。品目マスタの区分とは別で、承認の対象ではありません。1つの品目を複数の分類に入れられ、その明細はそれぞれの分類に数えます(分類ごとの合計は全体と一致しないことがあります)。無効の分類は集計に使わず、分類の無い品目は「未分類」にまとめます。

**在庫の月次の締め(月別総平均法)**

- 締めた月ごとに、単価 = (月初の金額 + 月中の仕入の金額) ÷ (月初の数量 + 月中の仕入の数量) で、品目の単価を1回計算して保存します。単価は会社全体で1つです。分母が 0 以下、または分子が負の時は前月の単価を引き継ぎます。
- 移動平均法ではありません。仕入は仕入日の月で数え、単価は月末に1回だけ計算します。
- 締めるのは、最後に締めた月の翌月の1か月ずつです。締め直しは、その月以降を古い順に計算し直します。締めた後に仕入を変えると、その月に警告が出ます(仕入の削除は検知しません)。
- 在庫の分析の「月別総平均法」は、最後に締めた月の単価を使います。

## 6. 環境

| 環境 | 動く場所 | Frontend の URL | 用途 |
|---|---|---|---|
| ローカル開発 | PC / Codespaces(`wrangler dev`) | http://localhost:8788 | 開発・テスト |
| Staging | Cloudflare(`--env staging`) | `https://my-erp-frontend-staging.<サブドメイン>.workers.dev` | 本番前の確認 |
| 本番 | Cloudflare | `https://my-erp-frontend.<サブドメイン>.workers.dev`(独自ドメインも可) | 業務で使う |

- ローカルでは D1・R2・KV を PC 上で再現します(`.wrangler/`)。
- `wrangler.jsonc` は Git 管理外で、ひな形(`wrangler.jsonc.example`)から `infra/scripts/sync-wrangler.mjs` で作ります(詳しくは README の1章)。

## 7. 設計ルール(共通)

- **1つの機能 = 1つのディレクトリ**: Backend は `routes/{領域}/{機能}/`、Frontend は `app/{領域}/{機能}/` に、その機能のファイルをまとめます。
- **共通の置き場は2種類だけ**: Backend は `platform/`(と承認の `workflow-engine/`)、Frontend は `app/_shared/`。「何でも入れる utils/common」は作りません。Backend と Frontend の両方で同じ処理は `packages/shared` に1つだけ置きます。
- **共通化は「同じ意味・同じ責務・同じ仕様」の時だけ**: 違う場合は重複を許して、各機能のディレクトリに置きます。
- **依存の向き**: 機能 → 共通 の向きだけにします。共通(`platform/`・`_shared/`)から特定の機能を参照してはいけません。
- **巨大な共通クラスを作らない**: 何でも対応する BaseService・CRUD Factory などは作りません。
- **変更してはいけないもの**(ユーザーの指示が無い限り): DB の migration、API の仕様、認証・認可、Cloudflare の設定。詳しくは [CLAUDE.md](../../CLAUDE.md) を参照してください。

各パッケージでの具体的なルールは、[バックエンドの構造](backend.md)・[フロントエンドの構造](frontend.md) にあります。
