# report-renderer

帳票 PDF の描画のコードです(PERF-07)。backend(`packages/backend`)と frontend(`packages/frontend`)の両方から、
`"report-renderer": "0.1.0"` で参照します(リポジトリのルートの npm workspaces で、`packages/report-renderer` にリンクされます)。

- DB・R2・Hono に依存しません。フォント・ロゴ・社印は `ArrayBuffer` で受け取り、PDF は `Uint8Array` で返します。
- 依存(pdf-lib・@pdf-lib/fontkit)は、リポジトリのルートの `package-lock.json` で管理します。依存の追加・変更はルートで行い、
  インストールは、リポジトリのルートで `npm ci` を実行してください(このフォルダでは実行しません)。
- テストは backend の vitest で行います(`packages/backend/src/platform/report-templates/report-renderer-equivalence.test.ts` など)。
