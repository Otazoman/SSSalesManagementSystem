// BUG-046: パスワードのルール(会社設定)の「説明」の部分。backend と frontend で同じ内容。
// 確かめるのは backend(platform/auth/password-policy.ts)で、画面はパスワードを入力する前に説明を表示するだけに使う。
export type PasswordPolicy = {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireDigit: boolean;
  requireSymbol: boolean;
};

export const PASSWORD_MIN_LENGTH_LOWER_BOUND = 8;
export const PASSWORD_MIN_LENGTH_UPPER_BOUND = 64;

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = {
  minLength: PASSWORD_MIN_LENGTH_LOWER_BOUND,
  requireUppercase: false,
  requireLowercase: false,
  requireDigit: false,
  requireSymbol: false,
};

const isTrue = (value: unknown) => value === true || value === "true";

// 会社設定の値からルールを作る。未設定・不正な値は初期値(8文字以上・文字の種類の指定なし)
export function toPasswordPolicy(settings: Record<string, unknown> | null | undefined): PasswordPolicy {
  const minLength = Number(settings?.password_min_length);
  return {
    minLength:
      Number.isInteger(minLength) &&
      minLength >= PASSWORD_MIN_LENGTH_LOWER_BOUND &&
      minLength <= PASSWORD_MIN_LENGTH_UPPER_BOUND
        ? minLength
        : DEFAULT_PASSWORD_POLICY.minLength,
    requireUppercase: isTrue(settings?.password_require_uppercase),
    requireLowercase: isTrue(settings?.password_require_lowercase),
    requireDigit: isTrue(settings?.password_require_digit),
    requireSymbol: isTrue(settings?.password_require_symbol),
  };
}

function requiredKinds(policy: PasswordPolicy): string[] {
  return [
    policy.requireUppercase && "英大文字",
    policy.requireLowercase && "英小文字",
    policy.requireDigit && "数字",
    policy.requireSymbol && "記号",
  ].filter((kind): kind is string => !!kind);
}

// 例: 「12文字以上で、英大文字・数字を含めてください」
export function describePasswordPolicy(policy: PasswordPolicy): string {
  const kinds = requiredKinds(policy);
  return kinds.length > 0
    ? `${policy.minLength}文字以上で、${kinds.join("・")}を含めてください`
    : `${policy.minLength}文字以上にしてください`;
}
