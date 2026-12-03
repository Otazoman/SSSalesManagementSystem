variable "account_id" {
  description = "CloudflareのアカウントID"
  type        = string
}

variable "d1_location_hint" {
  description = "D1の配置地域のヒント(apac など)。作成後は変更できない"
  type        = string
  default     = null
}

variable "r2_location" {
  description = "R2の配置地域のヒント(apac など)。作成後は変更できない"
  type        = string
  default     = null
}

# Turnstile のウィジェットを置くホスト名(Staging の Frontend の workers.dev のホスト名)。
# terraform.tfvars に書く(例: ["my-erp-frontend-staging.<サブドメイン>.workers.dev"])。空の時はウィジェットを作らない
variable "turnstile_domains" {
  description = "Turnstile のウィジェットを置くホスト名の一覧(Staging)"
  type        = list(string)
  default     = []
}
