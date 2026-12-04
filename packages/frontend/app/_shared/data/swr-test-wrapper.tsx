// テスト用: SWR のキャッシュを、テストごとに空にして分ける(前のテストの結果を使い回さない)。
// 重複の防止(dedupingInterval)は 0 にして、テストの中で読み込みの回数を数えやすくする。
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { SWR_BASE_CONFIG } from "./swr-provider";

export function SwrTestWrapper({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ ...SWR_BASE_CONFIG, provider: () => new Map(), dedupingInterval: 0 }}>
      {children}
    </SWRConfig>
  );
}
