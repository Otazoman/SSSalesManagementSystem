import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  output: "export",
  trailingSlash: false,
  images: {
    unoptimized: true,
  },
  // PERF-07 B-5: 帳票の描画の共有パッケージ(packages/report-renderer、file: で参照)は TypeScript のまま読み込むため、
  // Next.js でビルドの対象にする。packages/shared(backend と共用の小さな処理)も同じ
  transpilePackages: ["report-renderer", "shared"],
  // 共有パッケージは frontend の外(packages/report-renderer)にあり、npm workspaces のルートの node_modules を使うため、
  // Turbopack が読み込める範囲をリポジトリのルートまで広げる
  turbopack: {
    root: path.join(import.meta.dirname, "../.."),
  },
};

export default nextConfig;
