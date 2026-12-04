// 共通のスキーマ部品は packages/shared/src/validation/common-schema.ts に移した(Backend と Frontend で同じ定義を使うため)。
// ここは既存の読み込み先(機能の schema ファイルからの import)を変えないための再公開。
export { requiredString, requiredTrimmedString } from "shared/validation/common-schema";
