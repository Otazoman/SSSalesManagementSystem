import type { UpdateCompanySettingsInput } from "shared/admin/company-settings";

/**
 * KV(COMPANY_SETTINGS)の"config"キーを取得し、JSONとしてパースして返す。
 * 各機能でほぼ同一のまま重複実装されていたKV取得+パース処理を共通化したもの。
 * キーが存在しない・空文字の場合はnullを返す(未設定時の挙動は呼び出し側に委ねる)。
 * 値がJSONとして不正な場合はJSON.parseの例外をそのまま呼び出し側へ伝播する。
 */

// KVに保存された会社設定の型。保存値は shared の UpdateCompanySettingsInput(PUT の変換後の形)が正だが、
// 旧データは真偽値が "true"/"false" の文字列、数値が文字列で入っていることがあり、項目が欠けることもあるため、
// 項目はすべて任意にし、真偽値・数値は読み取り側で文字列も受けられる型にする。
// 未知のキーは従来どおり受け取れるよう index signature を残す(値は unknown として扱う)。
export type StoredBoolean = boolean | "true" | "false";
type WidenStoredValue<T> = T extends boolean
  ? StoredBoolean
  : T extends number
    ? number | string
    : T;

export type StoredCompanySettings = {
  [K in keyof UpdateCompanySettingsInput]?: WidenStoredValue<UpdateCompanySettingsInput[K]>;
} & Record<string, unknown>;

export async function getCompanySettings(
  kv: KVNamespace,
): Promise<StoredCompanySettings | null> {
  const raw = await kv.get("config");
  if (!raw || raw.trim() === "") return null;
  return JSON.parse(raw) as StoredCompanySettings;
}
