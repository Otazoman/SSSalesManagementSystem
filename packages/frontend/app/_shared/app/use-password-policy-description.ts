import { useCompanySettingsData } from "../data/use-company-settings-data";
import { describePasswordPolicy, toPasswordPolicy } from "shared/auth/password-policy";

/**
 * BUG-046: 会社設定のパスワードのルールの説明(「12文字以上で、数字を含めてください」など)を取得する共通hook。
 * ログイン中の画面(プロフィール・初回のパスワード変更)で使う。取得できない場合は null(説明を出さない)。
 */
export function usePasswordPolicyDescription(): string | null {
  const { settings } = useCompanySettingsData();
  // 未取得・取得失敗の時は null(説明を出さない)
  return settings ? describePasswordPolicy(toPasswordPolicy(settings)) : null;
}
