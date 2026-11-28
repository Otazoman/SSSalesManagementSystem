# 業務 API の権限の対応表(TSK-008 の案)

2026-11-28 作成。第1段階は書き込み(POST・PUT・PATCH・DELETE)だけを、画面の権限(`constants/screens.ts` の resource と create・update・delete)で確かめる。読み取り(GET)は今のまま。
確かめる API: create 67本・update 89本・delete 43本(対象外 24本)。
権限の判断は帳票 PDF と同じ `hasScreenPermission`(付与された全ロールの権限を合わせる。admin は全て可)。

## 決まったこと(2026-11-28 ユーザー確認済み)

- 承認の申請(submit-for-approval)・メール送信・取消(cancel・close)・帳票 PDF は **update** にする。
- CSV の取込は **create** にする(取込は登録と更新を兼ねるが、新しい行を作れるため)。
- 無効化(suspend)・削除の申請(request-deletion)は **delete** にする(画面の「利用停止」ボタンは削除の権限で出し分けている)。
- 既存の伝票への操作(再試行・解放・在庫へ移す・調整・訂正・入荷・紐付け・失注・直送の完了など)は **update** にする。
- 受注の画面からの一括出荷(bulk-shipment-execute)は、出荷の画面の権限ではなく **受注の画面の update** にする(受注の画面の操作のため)。プレビュー(bulk-shipment-plan)は書き込まないため対象外。
- 在庫の API は、出荷(stock-shipments・shipment-instructions)= `inventory_shipping`、入荷(stock-receipts・receipt-instructions)= `inventory_receiving`、それ以外(棚卸・廃棄・品質区分・返品・倉庫間移動・一時保管)= `inventory_audit` にする(一時保管は BUG-111 に合わせる)。
- 入金(sales-cash-receipts)は請求管理の画面から使うため `sales_billing`、納入先(partner-delivery-destinations)は `master_partners`、倉庫の担当者(warehouse-contacts)は `master_warehouses` にする。
- `/api/approvals`(マスタの変更申請)と `/api/document-completion`(進捗の完了の手動設定)は、本文の内容で画面が変わるため第2段階にする。
- (段階2の確認。2026-11-28)見積の編集から版を上げて保存する時は `POST /register` を使うため **create** のまま(新しい行を作るため。編集ボタンは更新の権限で出るので、更新の権限だけの人は版を上げられない)。
- (段階2の確認。2026-11-28)商談の添付の追加・削除と、見込みの連絡先の登録・更新は、商談の編集フォームの中の操作のため **update** にする(見込みの連絡先の削除は delete のまま)。
- (段階2の確認。2026-11-28)一括メール送信(見積・受注・売上・請求)と受注の一括出荷のボタンは、画面でも更新の権限で出し分ける。
- (段階3の確認。2026-11-28)購買は表のとおり(変更なし)。発注の一括メール送信のボタンも、画面で更新の権限で出し分ける。一覧の行から編集フォームが開く件などの画面のずれは TSK-020 で直す。
- (段階4の確認。2026-11-28)在庫も他の業務と同じルール(更新・取消・メール送信・既存の伝票への操作は update)で確かめる。在庫の画面はこれらを登録の権限(canCreate)で出し分けているため、画面は TSK-020 で update に合わせて直す。
- (段階4の確認。2026-11-28)倉庫間移動は、登録が出荷の画面(`inventory_shipping`)、受け入れ・完了が入荷の画面(`inventory_receiving`)の操作のため、その画面の権限にする(下の表を修正済み)。
- (段階4の確認。2026-11-28)振替・返品・廃棄の登録は、在庫の照会のタブ(出荷・入荷・在庫棚卸の3画面にある)から使うため、3画面の**どれかの** create があれば可にする(`describeApiRoute` の `permission` に配列を渡す)。編集(PUT)・CSV の取込は在庫棚卸の画面だけのため `inventory_audit`。
- (段階5の確認。2026-11-28)マスタは表のとおり。添付ファイルのアップロード(`/upload`。取引先・品目・倉庫)は、新規・編集の両方のフォームから使うため、その画面の create か update のどちらかで可にする。
  以前の表の `/api/partners` の `DELETE partners/${cleanKey}` は実在するルートではなかった(削除した)。取引先の納入先・倉庫の担当者は表のとおり(画面は親の画面の更新の権限で出し分けているため、TSK-020 で直す)。
- (段階6の確認。2026-11-28)会計の4画面はすべての操作を更新の権限で出し分けているため、仕訳の転記(`/api/journal-sources/post`)も **update** にする(下の表を修正済み)。ほかの4本は表のとおり。
- (段階7の確認。2026-11-28)進捗の工程ごとの担当の設定(`/api/progress/stage-owners` の PUT・CSV の取込)は、管理の画面(`/admin/progress-stage-owners`)から使い、すでに管理者専用(guard-admin-apis)のため対象外にする(下の表を修正済み)。案件ごとの担当の設定(`/case-assignment`)は表のとおり。
- (段階9。2026-11-28)`/api/approvals/request-update` は、本文の targetType の画面の、requestType に応じた権限(REGISTER は create、UPDATE・省略は update、SUSPEND・DELETE は delete)で確かめる。
  申請の種類 → 画面は `routes/workflow/approvals/approval-permission.ts`。登録されていない targetType は 400。承認機能が ON の時のマスタの無効化の申請(UPDATE で本文の状態が suspended)は delete(OFF の時の `POST /:id/suspend` と同じ)。`/api/document-completion/:stage/:id` の PUT は、工程の伝票の画面の update(`routes/document-completion/index.ts`)。

## Staging のロールの権限との照合(2026-11-28。段階0)

- 有効でロールの無いユーザーは 0人(全員の書き込みが 403 になることは無い)。
- `inventory_temporary_holdings` の権限を持つロールは無い。一時保管の API は BUG-111 のとおり `inventory_audit` で判定する(上で修正済み)。
- 画面の出し分けと矛盾する権限の付け方は見当たらない(例: マスタの削除・利用停止の権限は管理者だけで、画面も削除の権限のボタン)。
- 各段階で、画面のボタンの出し分け(canCreate・canUpdate・canDelete)と、この表の権限が合っているかを確かめてから入れる。

## 対象外にするルーター

| ルーター | 理由 |
|---|---|
| `/api/approval-flows` | 管理者専用(guard-admin-apis で確認済み) |
| `/api/audit-logs` | 管理者専用 |
| `/api/d1-explorer` | 管理者専用 |
| `/api/mail-logs` | 管理者専用 |
| `/api/mail-settings` | 管理者専用 |
| `/api/otp-logs` | 管理者専用 |
| `/api/r2-explorer` | 管理者専用 |
| `/api/roles` | 管理者専用 |
| `/api/announcements` | 書き込みは管理者専用 |
| `/api/company-settings` | 書き込みは管理者専用 |
| `/api/departments` | 書き込みは管理者専用 |
| `/api/permissions` | 書き込みは管理者専用 |
| `/api/screen-descriptions` | 書き込みは管理者専用 |
| `/api/tax-categories` | 書き込みは管理者専用 |
| `/api/users` | 書き込みは管理者専用(本人のパスワード変更などは除く) |
| `/api/auth` | 本人の操作(ログイン・プロフィール) |
| `/api/user-preferences` | 本人の表示設定 |
| `/api/workflow-tasks` | 承認者かどうかをサーバーで確認済み(assertCanDecideTask) |
| `/api/journal-export` | 書き込みなし |
| `/api/stocks` | 書き込みなし |
| `/api/report-assets` | 書き込みなし |

## 確かめるルーターと API

### `/api/accounts` → `master_accounts`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:code` | delete |  |
| POST | `/:code/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:code` | update |  |

### `/api/business-locations` → `master_business_locations`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/item-structures` → `master_structures`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |

### `/api/item-reorder-settings` → `master_item_reorder_settings`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/journal-posting-rules` → `accounting_journal_rules`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| PUT | `/:eventType` | update |  |

### `/api/journal-posting-events` → `accounting_journal`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/retry` | update | 既存の伝票への操作 |

### `/api/journal-sources` → `accounting_journal`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/post` | update | 仕訳の転記(会計の画面はすべて更新の権限で出し分けている。段階6で変更) |
| POST | `/preview` | 対象外 | POST だが読み取り(第1段階は読み取りを確かめない) |

### `/api/journal-batches` → `accounting_journal_edit`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/correct` | update | 既存の伝票への操作 |

### `/api/journal-export-format` → `accounting_journal_export_format`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| PUT | `/` | update |  |

### `/api/progress` → `progress_overview`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/stage-owners/bulk-register` | 対象外 | 管理者専用(guard-admin-apis で確認済み。段階7で確認) |
| PUT | `/case-assignment` | update |  |
| PUT | `/stage-owners` | 対象外 | 管理者専用(guard-admin-apis で確認済み。段階7で確認) |

### `/api/receipt-instructions` → `inventory_receiving`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/cancel` | update | 取消・完了 |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/shipment-instructions` → `inventory_shipping`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/cancel` | update | 取消・完了 |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/stock-audits` → `inventory_audit`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/stock-disposals` → `inventory_audit`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create(`inventory_shipping`・`inventory_receiving`・`inventory_audit` のどれか) | 在庫の照会のタブ(3画面)から使う |
| PUT | `/:id` | update |  |

### `/api/stock-receipts` → `inventory_receiving`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/stock-reclassifications` → `inventory_audit`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/register` | create(`inventory_shipping`・`inventory_receiving`・`inventory_audit` のどれか) | 在庫の照会のタブ(3画面)から使う |
| PUT | `/:id` | update |  |

### `/api/stock-returns` → `inventory_audit`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create(`inventory_shipping`・`inventory_receiving`・`inventory_audit` のどれか) | 在庫の照会のタブ(3画面)から使う |
| PUT | `/:id` | update |  |

### `/api/temporary-holdings` → `inventory_audit`(BUG-111: 一時保管のタブは在庫・棚卸管理の権限で判定する)

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/adjust` | update | 既存の伝票への操作 |
| POST | `/:id/move-to-stock` | update | 既存の伝票への操作 |
| POST | `/:id/release` | update | 既存の伝票への操作 |
| POST | `/receive` | create |  |

### `/api/stock-transfers` → `inventory_shipping`・`inventory_receiving`(段階4で変更)

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/close` | update(`inventory_receiving`) | 取消・完了(入荷の画面の操作) |
| POST | `/:id/receive` | update(`inventory_receiving`) | 既存の伝票への操作(入荷の画面の操作) |
| POST | `/register` | create(`inventory_shipping`) | 出荷の画面の操作 |

### `/api/stock-shipments` → `inventory_shipping`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/locations` → `master_locations`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/partner-contacts` → `master_contacts`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/partner-delivery-destinations` → `master_partners`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/partners` → `master_partners`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id/purge` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| POST | `/upload` | create か update | 添付ファイルのアップロード(新規・編集の両方のフォームから使う) |
| PUT | `/:id` | update |  |

### `/api/product-prices` → `master_prices`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |

### `/api/products` → `master_products`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| POST | `/upload` | create か update | 添付ファイルのアップロード(新規・編集の両方のフォームから使う) |
| PUT | `/:id` | update |  |

### `/api/projects` → `master_projects`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/purchase-requisitions` → `purchase_requisitions`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/purchase-orders` → `purchase_orders`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/direct-shipment-completion` | update | 既存の伝票への操作 |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |
| PUT | `/:id/delivery-dates` | update |  |

### `/api/purchase-recognitions` → `purchase_receipts`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/purchase-payments` → `purchase_payment`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/:id/disbursements` | create |  |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/disbursements/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/firm-banking-export` | 対象外 | POST だが読み取り(第1段階は読み取りを確かめない) |
| POST | `/firm-banking-preview` | 対象外 | POST だが読み取り(第1段階は読み取りを確かめない) |
| POST | `/register` | create |  |

### `/api/quotes` → `sales_quotes`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/cancel-lost` | update | 取消・完了 |
| POST | `/:id/mark-lost` | update | 既存の伝票への操作 |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/sales-orders` → `sales_orders`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/retry-backorder` | update | 既存の伝票への操作 |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/:id/submit-update` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/bulk-shipment-execute` | update | 受注から出荷指示・出庫を作る(受注の画面の操作) |
| POST | `/bulk-shipment-plan` | 対象外 | プレビュー(DB に書き込まない) |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/sales-invoices` → `sales_invoices`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/request-deletion` | delete | 削除の申請 |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id/:attachmentId` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/sales-billing` → `sales_billing`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/payment-receipts` | create |  |
| POST | `/:id/pdf (共通・確認済み)` | update | 帳票 PDF(今も確認済み) |
| POST | `/:id/send-email` | update | メール送信 |
| POST | `/:id/submit-for-approval` | update | 承認の申請 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/bulk-send-email` | update | メール送信 |
| POST | `/download-request/:id` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/download-verify/:id` | 対象外 | 社外ダウンロード(ログイン前。OTP で確認) |
| POST | `/payment-receipts/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |

### `/api/sales-cash-receipts` → `sales_billing`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/link` | update | 既存の伝票への操作 |
| POST | `/register` | create |  |

### `/api/sales-deals` → `sales_deals`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| DELETE | `/:id/attachments/:attachmentId` | update | 商談の編集フォームの中の操作 |
| DELETE | `/prospect-contacts/:id` | delete |  |
| POST | `/:id/attachments` | update | 商談の編集フォームの中の操作 |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/prospect-contacts` | update | 商談の編集フォームの中の操作 |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |
| PUT | `/:id/tasks/:taskId/done` | update |  |
| PUT | `/prospect-contacts/:id` | update | 商談の編集フォームの中の操作 |

### `/api/units` → `master_units`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:code` | delete |  |
| POST | `/:code/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| PUT | `/:code` | update |  |

### `/api/warehouses` → `master_warehouses`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/bulk-register` | create | CSV の取込(登録・更新を含む) |
| POST | `/register` | create |  |
| POST | `/upload` | create か update | 添付ファイルのアップロード(新規・編集の両方のフォームから使う) |
| PUT | `/:id` | update |  |

### `/api/warehouse-contacts` → `master_warehouses`

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| DELETE | `/:id` | delete |  |
| POST | `/:id/suspend` | delete | 無効化(画面では削除の権限のボタン) |
| POST | `/register` | create |  |
| PUT | `/:id` | update |  |

### `/api/approvals` → 本文の targetType の画面(段階9)

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| POST | `/request-update` | requestType による(REGISTER は create、UPDATE・省略は update、SUSPEND・DELETE は delete。本文の状態が suspended の UPDATE は delete) | 画面は targetType で決まる(`approval-permission.ts`)。登録されていない targetType は 400 |

### `/api/document-completion` → パスの工程の伝票の画面(段階9)

| メソッド | パス | 権限 | 備考 |
|---|---|---|---|
| PUT | `/:stage/:id` | update | 画面は工程で決まる(見積は sales_quotes、入荷・入庫は inventory_receiving など) |
