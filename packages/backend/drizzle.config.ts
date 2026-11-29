import { defineConfig } from "drizzle-kit";

export default defineConfig({
  // 読み込むスキーマ（設計図）のパス
  schema: "./src/db/schema.ts",

  // 生成されたSQL（マイグレーションファイル）の出力先。
  // TSK-012: 業務DB(DB)の migration は drizzle/main(wrangler の migrations_dir と同じ)。他のDBは package.json の db:generate-* で出力先を指定する
  out: "./drizzle/main",

  // 使用するデータベースの種類（D1はSQLiteベース）
  dialect: "sqlite",
});
