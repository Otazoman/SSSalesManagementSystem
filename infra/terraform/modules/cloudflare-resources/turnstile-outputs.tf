# Turnstile の値。sitekey は画面のビルドに、secret は Secrets Store(TURNSTILE_SECRET_KEY)に入れる。
# sync-wrangler.mjs は wrangler_bindings だけを読むため、この出力は使わない(手で登録する)。
output "turnstile_site_key" {
  description = "Turnstile のサイトキー(公開値)。ウィジェットが無い時は null"
  value       = one(cloudflare_turnstile_widget.login[*].sitekey)
}

output "turnstile_secret_key" {
  description = "Turnstile の秘密の値。Secrets Store の TURNSTILE_SECRET_KEY に登録する。ウィジェットが無い時は null"
  value       = one(cloudflare_turnstile_widget.login[*].secret)
  sensitive   = true
}
