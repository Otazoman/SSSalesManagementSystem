# フロントエンドの構造

`packages/frontend` は、画面(Next.js)と、それを配信・中継する Frontend Worker(`proxy.ts`)からなります。
システム全体の中での位置づけは [全体設計](overview.md) を参照してください。

## 1. 仕組みの概要

- 画面は Next.js 16 / React 19 / Tailwind CSS 4 で作り、`npm run build` で**静的ファイル**(`out/`)に書き出します(`next.config.ts` の `output: "export"`)。
  サーバー側で動く Next.js の機能(Server Components の動的処理・API Routes など)は使いません。
- 静的ファイルは、Frontend Worker が Workers Assets(`env.ASSETS`)から配信します。
- 画面からの API 呼び出しは、すべて同じ URL の `/api/*` に送ります。`proxy.ts` が Backend に中継します。

## 2. ディレクトリ構成

```text
packages/frontend/
├─ proxy.ts                    Frontend Worker 本体(ページのアクセス制御・/api/* の中継)
├─ wrangler.jsonc.example      Worker の設定のひな形(wrangler.jsonc はここから生成する。Git管理外)
├─ next.config.ts              静的書き出しの設定
├─ out/                        ビルド結果(Git管理外)
└─ app/
   ├─ layout.tsx               全画面共通の枠(ヘッダー・サイドメニュー・スマホ用のドロワー)
   ├─ page.tsx                 トップ(初期設定済みかを確認して振り分ける)
   ├─ PermissionGuard.tsx      画面権限の確認(権限が無ければ AccessDenied を表示)
   ├─ types.ts                 アプリ全体の型
   ├─ _shared/                 複数の機能で使う共通部品(下の5章)。アプリ全体の状態は `_shared/app/`(ログインユーザー・メニュー・画面権限・テーマ・画面説明)
   │
   ├─ dashboard/ profile/ progress/                    ダッシュボード・プロフィール・進捗確認
   ├─ sales/                   販売(商談・見積・受注・売上・請求/入金)
   ├─ purchase/                購買(購買申請・発注・仕入・支払)
   ├─ inventory/               在庫(入荷・出荷・在庫照会・棚卸)
   ├─ accounting/              会計(仕訳の出力・修正、仕訳ルール、出力形式)
   ├─ master/                  業務マスタ
   ├─ admin/                   システム管理(ロールが admin のユーザーのみ)
   ├─ workflow/                承認(承認タスク・承認履歴)
   │
   ├─ login/ setup-init-admin/ forgot-password/ password-reset/ force-password-change/   ログイン関連
   └─ *-download/              取引先・外部倉庫向けの OTP ダウンロード画面(ログイン不要)
```

## 3. 1つの画面(機能)のファイル構成

```text
app/sales/quotes/
├─ page.tsx          画面の入口。権限の確認(usePagePermissions)と、部品の組み立て
├─ _components/      この画面だけで使う部品(フォーム・一覧表・検索欄・モーダルなど)
├─ _hooks/           この画面だけで使う状態管理と API 呼び出し
└─ _types/index.ts   この画面だけで使う型
```

- テストは部品と同じ場所に置きます。`*.test.ts(x)` は jsdom で動く通常のテスト、`*.browser.test.tsx` は実ブラウザ(Chromium)で動く表示のテストです。
- ディレクトリ名が `_` で始まるものは、Next.js のページ(URL)になりません。

### 3-1. 何をどこに書くか

| 場所 | 書いてよいもの | 書いてはいけないもの |
|---|---|---|
| `page.tsx` | 画面の入口、`usePagePermissions()` の呼び出し、部品の配置 | `fetch` の直書き、複雑な業務ロジック(`_hooks` へ) |
| `_components/` | その画面専用の部品 | 2つ以上の画面で使う見た目(`_shared/ui` へ) |
| `_hooks/` | その画面専用の状態管理・API 呼び出し | アプリ全体で1つだけのもの(認証・メニュー・権限は `_shared/app`) |
| `_types/` | その画面だけで使う型 | 2つ以上の画面で同じ形の型(`_shared/types` へ) |
| `_shared/ui/` | 状態を持たない、再利用できる表示部品 | API 呼び出し、業務ロジック |
| `_shared/hooks/` | 2つ以上の画面で使う汎用ロジック(API・ページング・CSV など) | 特定の画面の業務ルール |
| `_shared/app/`・`PermissionGuard.tsx` | アプリ全体で1つだけの認証・権限・メニューの状態 | 特定の画面のロジック |

### 3-2. 依存の向き

```text
app/{領域}/{機能}/page.tsx
  → _hooks/*      → app/_shared/hooks/*(API・ページング・CSV など)
  → _components/* → app/_shared/ui/*
app/_shared/app/*、PermissionGuard.tsx
  → すべての画面から使われる(画面側から書き換えない)
```

`app/_shared/*` から特定の画面の `_hooks`・`_components`・`_types` を参照してはいけません。

## 4. Frontend Worker(proxy.ts)

| 処理 | 内容 |
|---|---|
| `/api/*` の中継 | ログイン不要の API 以外は、有効なセッション cookie(`session_token`)を確認します。無ければ 401 を返します。確認できたら `X-API-KEY` を付けて、Service Binding(`env.BACKEND`)で Backend に転送します |
| ページのアクセス制御 | 公開ページ(ログイン関連・OTP ダウンロード)と静的ファイル以外は、ログインしていなければ `/login` に移動します |
| 管理画面の制限 | `/admin` 配下は、ロールが `admin` でなければ `/dashboard?error=unauthorized` に移動します |
| 静的ファイルの配信 | Workers Assets から返します。URL に対応するファイルが無い場合は、Next.js の画面を返せるよう補正します |
| 回数の制限・Turnstile | ログイン前の API を IP ごとに回数で制限します(`RATE_LIMIT_AUTH`・`RATE_LIMIT_SENSITIVE` の binding。無い時は制限しない)。ログイン・パスワード再設定・初期管理者の登録の確認の token(`cf-turnstile-response` ヘッダー)を Siteverify で確かめます(`TURNSTILE_SECRET_KEY`。無い時・読めない時は、これらの API を 500 で止める)。判定は `app/_shared/security/` にあります |

- ログイン不要の API・公開ページの一覧は `proxy.ts` の中にあります。取引先向けの画面などを追加するときは、ここにも追加が必要です。
- `proxy.ts` のテストは `proxy.test.ts`(`vitest.config.mts`)です。

## 5. 共通部品(_shared)

| ディレクトリ | 内容 |
|---|---|
| `_shared/ui/` | 画面の部品。`DataTable`(一覧表)、`FormField`・`FormGrid`・`FormActions`(入力フォーム)、`Modal`・`SidePanel`、`Button`、`MessageBanner`(メッセージ)、`StatusBadge`・`StatusTabs`・`StatusPillTabs`(状態の表示・絞り込み)、`Pagination`、`SearchPanelShell`・`ListToolbar`(検索・一覧の操作)、`PageHeader`、`TableScroll`(表の横スクロール)、`MailSendModal`・`OtpDownloadCard`(メール送信・OTP)、`ConfirmProvider`(削除などの確認。`useConfirm()` で使う)、`HtmlEditor`・`RichHtml`(リッチテキスト)、`DocumentCompletionControl`(伝票の完了/進行中)、`ApplicantDepartmentSelect`(申請部署)など |
| `_shared/hooks/` | `use-api-fetch`(API 呼び出し)、`use-paginated-list`(ページング付きの一覧)、`use-csv-download`・`use-csv-import`(CSV)、`use-attachment-upload`(添付ファイル)、`use-otp-download`・`use-instruction-download`(OTP・指示書のダウンロード)、`use-deep-link-id`(URL の `?editId=` などで伝票を開く)、`use-confirm`(確認。**ブラウザの `confirm`・`alert` は使わず**、`const confirm = useConfirm();` → `if (!(await confirm("削除しますか？"))) return;`) |
| `_shared/documents/` | 伝票(見積・受注・売上・発注・購買申請)で共通の処理: 金額の計算(`compute-document-amounts`)・添付の行(`use-document-attachment-rows`)・保存用の FormData(`build-document-form-data`)・1件のメール送信の流れ(`send-document-mail`) |
| `shared/date/jst-date`(`packages/shared`) | 日本時間の日付(`todayJst`・`formatJstDate`・`addMonthsToDate`)。**「今日」は必ずこれで作る**(`new Date().toISOString().slice(0, 10)` は UTC のため、朝9時前は前日になる)。Backend と同じもの |
| `_shared/tax-amounts.ts` | 消費税の端数処理の画面用の選択肢(`TAX_ROUNDING_MODE_OPTIONS`)。計算は `report-renderer/compute-tax-amounts` を再公開(Backend と同じ計算) |
| `shared/auth/password-policy`(`packages/shared`) | 会社設定のパスワードのルールの説明(`describePasswordPolicy`)。確かめるのは Backend の `platform/auth/password-policy.ts`。画面では `_shared/app/use-password-policy-description` で説明を出すだけ |
| `shared/id/master-types`(`packages/shared`) | 採番のマスタの種類の一覧(会社設定の画面で使う)。Backend と同じもの |
| `_shared/app/` | アプリ全体で1つだけの状態(ログインユーザー・メニュー・画面権限・テーマ・画面説明)と、アプリ全体の設定を読む hook(`use-tax-rounding-mode`(消費税の端数処理)・`use-password-policy-description`(パスワードの決まりの説明)) |
| `_shared/status/` | 伝票・マスタ・承認・消込などの状態の表示名と色 |
| `_shared/data/` | データの読み込み(SWR)の共通設定。`swr-provider.tsx`(読み込み関数・全体の設定)、`swr-presets.ts`(マスタ・伝票の設定と使い方の決まり)。5-2 参照 |
| `_shared/api/`・`_shared/types/` | 一覧のレスポンス、添付ファイル、選択肢などの共通の型。`types/master-rows.ts` は品目・取引先の1行の型。`api/product-scan.ts` は読み取りで品目を1件引く(`lookupProductByScanCode`) |
| `_shared/ui/MasterSearchSelect.tsx` | マスタの候補検索の欄(PERF-13)。欄にフォーカス・クリック・↓で、文字が空のまま1ページ目を読んで候補を出す(絞り込みなし)。入力すると、入力が止まってから(300ms)その文字で探し直す(入力中は「検索中…」)。候補は20件ずつ読み、一覧の下の「さらに表示」で次のページを追加する(自動では読まない。件数は「全 N 件中 M 件を表示」)。`searchUrl(keyword, page)` が page(1始まり)の URL を返す。選んだ行を `onChange(row)` で返す。`ProductSearchSelect`(品目)・`PartnerSearchSelect`(取引先)が URL を組み立てる。選択中の名前は `selected`、無ければ `byIdsBaseUrl` の by-ids で読む(同じ tick の欄の読みは1回にまとめ、読んだ行はキャッシュする)。`required` は選んだ値で判定する: 文字を入力しただけで選んでいない時は入力欄に `setCustomValidity`(「候補から選んでください」)を立てて form を無効にする。入力中の文字は、欄から出る(blur)・Escape で選択中の名前に戻す。選んだ値は「選ぶ」「クリア」の時だけ変わる(入力だけでは変えない)。`PartnerSearchSelect` は `getLabel`(表示名)を渡せる(商談の「(見込み客)」表示)。`types` に `"all"` を渡すと種別を絞らない(types を送らない・履歴や検索の絞り込み用。入力欄の候補は種別を絞る) |
| `_shared/hooks/master-row-batch.ts` | マスタの行を id で読む共通の口(`requestMasterRowById`・`requestMasterRowsByIds`)。同じ tick の id を1回の by-ids にまとめ(200件ずつ)、読んだ行は id 単位で5分キャッシュする。読み込み済みの id は読まない |
| `_shared/hooks/use-master-search.ts`・`use-master-names.ts` | 候補の読み込み(`useMasterSearchPaged`: ページを積み上げる。キーワードが変わると page 1 から読み直す。`useMasterSearch` は1ページだけの読み込み)・1件の行の読み込み(`useMasterRowById`)。`useProductNames(ids)`・`usePartnerNames(ids)`・`useLocationNames(ids)` は、画面に出ている id のうち読んでいない分だけを読んで引く。`useUserNames(ids)` は従業員番号を読み、氏名(`displayUserName` と同じ表示)を返す(読めない時は従業員番号のまま) |
| `_shared/ui/ProductSearchSelect.tsx`・`PartnerSearchSelect.tsx`・`LocationSearchSelect.tsx`・`UserSearchSelect.tsx` | `MasterSearchSelect` を包んだ候補検索の欄。品目・取引先は値が id。`LocationSearchSelect`(`warehouseId` 必須。空の時は無効で「先に倉庫を選んでください」)は値がロケーション id、表示は「名前(コード)」。`UserSearchSelect` は値が従業員番号(`employeeNumber`)、表示は「氏名(社員番号)」で、`departmentId`・`roleId` で絞れる。ロケーション・ユーザーの `status` は `"active"`(既定)または `"all"`。ユーザーの by-ids は従業員番号で行を照らし合わせる(`master-row-batch` の `getKey`) |
| `_shared/ui/DocumentPickerList.tsx`・`DocumentSelectField.tsx` | 伝票の一覧・選んだ伝票の取引先名は、表示している行の取引先の id だけを `usePartnerNames` で引く(全件の取引先は読まない) |

### 5-1. API の呼び出し

API は `apiFetch()`(`_shared/hooks/use-api-fetch.ts`)で呼びます。

```ts
const units = await apiFetch<UnitRecord[]>("/api/units?status=active");
await apiFetch("/api/units/register", {
  method: "POST",
  json: { id, name },                         // JSON を送る
  defaultErrorMessage: "単位の登録に失敗しました",
});
```

- cookie の送信(`credentials: "include"`)を必ず付けます。
- エラーの時は、Backend のメッセージ(`message` → `error` の順)、無ければ `defaultErrorMessage` で例外を投げます。画面では `catch` して `MessageBanner` などで表示します。

### 5-2. データの読み込み(SWR)

マスタ・一覧などの読み込みは SWR(`useSWR`)で書きます。読み込み関数は `apiFetch` と同じ(失敗時は Backend の message で Error を投げる)です。

- 全画面の共通設定は `app/layout.tsx` の `SwrProvider` で付けます。ウィンドウに戻った時・再接続時・一定時間ごとの読み直しはしません。失敗しても自動で再試行しません(無料プランのリクエスト上限のため、API の回数を増やさない)。
- データの種類で preset を選びます(`_shared/data/swr-presets.ts`)。
  - `MASTER_SWR_OPTIONS`: マスタ(単位・取引先など)。一度読んだ key は5分間、開き直しても読みません。
  - `DOCUMENT_SWR_OPTIONS`: 伝票(見積・受注など)。2秒以内の重複だけ防ぎます。
- 保存・削除・承認・無効化の後は、変えた画面の key を `mutate()` で読み直します(5分のキャッシュを残さない)。一覧の例は `app/_shared/hooks/use-paginated-list.ts` の `refetch` を参照してください。
- 読み込みの決まり(preset の選び方・注意点)は `swr-presets.ts` の先頭にまとめています。
- テストは `SwrTestWrapper`(`_shared/data/swr-test-wrapper.tsx`)で包みます。キャッシュはテストごとに空になり、重複の防止は 0 になります。
- 一覧は `usePaginatedList`(`_shared/hooks/use-paginated-list.ts`)が SWR で読みます。マスタの一覧は `cachePreset: "master"` を渡します(単位・商品・取引先など)。指定しない時は伝票と同じ `DOCUMENT` の preset です。`apiFetch` を直接使う画面は従来のままです。

## 6. ログイン・メニュー・画面権限

| 仕組み | 場所 | 内容 |
|---|---|---|
| ログインユーザーとメニュー | `app/_shared/app/use-auth-and-menu.ts` | ログイン後に `/api/auth/profile`(ユーザー・権限)と `/api/permissions/screens`(画面一覧)を取得し、サイドメニューを作ります |
| 画面の表示可否 | `app/PermissionGuard.tsx` | 今の URL の画面に対する権限(`{resource}:menu`)が無ければ、`AccessDenied` を表示します。ロール `admin` はすべて表示できます |
| 画面内の操作の可否 | `app/_shared/app/use-page-permission.ts` | `usePagePermissions()` で `canRead`・`canCreate`・`canUpdate`・`canDelete` と、機能ごとの承認機能の有効/無効を取得します。ボタンの表示・活性の切り替えに使います |

- 画面の定義(URL・名前・メニューのカテゴリ・権限の単位)は、Backend の `packages/backend/src/constants/screens.ts` にあります。**新しい画面を追加するときは、ここへの登録が必要**です(登録しないとメニューに出ず、権限も設定できません)。
- 画面の権限が無い時は、参照だけの表示にします。入力欄を無効にし(販売・購買のフォームは `<fieldset disabled>` で止めています)、保存・承認の申請・メール送信などのボタンは出しません。一覧の行から開く時も同じです。
- ボタンの出し分けは、API が確かめる権限と同じにします([Backend の業務 API の権限](backend.md#業務-api-の権限画面の権限で確かめる))。
- 画面権限は主に Frontend で制御しています。Backend 側の状況は [全体設計の4-2](overview.md#4-2-権限画面権限) を参照してください。

## 7. 画面作りのルール

### 7-1. 文字の色(見やすさ)

薄いグレーの文字は使いません(CLAUDE.md #20)。

- 入力欄(input・select・textarea)は `bg-white text-slate-900` を必ず指定します。
- ボタンは、通常 `bg-white text-slate-800`、主要なボタン `bg-slate-900 text-white` のように文字色を必ず指定します。
- 本文・ラベル・表のセルは `text-slate-700` 以上(ラベルは `text-slate-800` 推奨)にします。
- `text-slate-500` は、無効状態・プレースホルダ・空欄の「-」表示にだけ使えます。補足文は `text-slate-600` が下限です。

### 7-2. 画面幅への対応(スマートフォン・タブレット)

- スマートフォン(375px)・タブレット(768px)・PC(1280px)で崩れないようにします。
- モーダル・入力欄の並び・表の横スクロールは、共通部品(`Modal`・`FormGrid`・`TableScroll`・`DataTable`)を使います。独自に作ると崩れやすいため、`app/_shared/responsive-guard.test.ts` が独自実装の数を監視しています(増えるとテストが失敗します)。
- 実ブラウザでの確認は `npm run test:browser` です(README の9章)。

### 7-3. 文言

画面の用語・メッセージ・ボタンの書き方は [用語集](../glossary.md) に合わせます。

### 7-4. ファイルの大きさと役割

1ファイルの目安は500行・1ファイル1つの役割です。大きい hook は役割ごとの小さい hook に分け、元の hook は組み合わせ役として同じ値を返します。

## 8. テスト

| 種類 | 設定ファイル | 対象 | 実行 |
|---|---|---|---|
| Frontend Worker | `vitest.config.mts` | `proxy.test.ts` | `npm test`(前半) |
| 画面・フック(jsdom) | `vitest.config.react.mts` | `app/**/*.test.{ts,tsx}` | `npm test`(後半) |
| 実ブラウザ(Chromium) | `vitest.config.browser.mts` | `app/**/*.browser.test.tsx` | `npm run test:browser` |

## 9. 命名のルール

| 対象 | ルール | 例 |
|---|---|---|
| 画面専用のフック | `use{機能}.ts`(既存)/ 新規は `use-{機能}.ts` も可 | `useQuoteForm.ts` |
| 共通のフック | `use-{機能}.ts`(ケバブケース、`_shared/hooks`) | `use-api-fetch.ts` |
| 共通の部品 | パスカルケース | `DataTable.tsx`、`MessageBanner.tsx` |
| 画面専用の型 | `_types/index.ts` の中でパスカルケース | `QuoteRecord` |
| 共通の型 | `_shared/types/{関心事}.ts` | `lookup.ts`、`attachment.ts` |

既存のコードには、このルールから外れた名前も残っています。一括での名前変更はせず、新しく作るファイル・手を入れるファイルから揃えます。
