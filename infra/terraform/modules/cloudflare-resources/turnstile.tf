# Cloudflare Turnstile(ボット対策)のウィジェット。ログイン・パスワード再設定・初期管理者の登録の画面に置く。
# - sitekey は公開してよい値。フロントのビルド時に NEXT_PUBLIC_TURNSTILE_SITE_KEY へ入れる(infra/README.md 参照)。
# - secret は秘密の値。Secrets Store(TURNSTILE_SECRET_KEY)へ手で登録する(Secrets Store は Terraform の管理外のため)。
#   ただし secret は Terraform の状態ファイル(tfstate)にも入る。状態ファイルは Git 管理外のまま扱うこと。
# - turnstile_domains が空の間は、ウィジェットを作らない(本番など、まだ設定しない環境はそのまま)。
resource "cloudflare_turnstile_widget" "login" {
  count      = length(var.turnstile_domains) > 0 ? 1 : 0
  account_id = var.account_id
  name       = "my-erp-login${var.name_suffix}"
  domains    = var.turnstile_domains
  mode       = "managed"
}
