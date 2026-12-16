"use client";

// 読み取り(スキャン)で読んだ品目コードを、backend で1件引く(PERF-13)。
// 読んだ順に1件ずつ照合する(前の照合が終わってから次を始める)。同じコードを照合の途中にまた読んだ時は捨てる(二重読み取り)。
import { useCallback, useRef } from "react";
import { lookupProductByScanCode } from "../../_shared/api/product-scan";
import type { ProductListRow } from "../../_shared/types/master-rows";

/** 照合が失敗した時の文言(lookupProductByScanCode の既定と同じ) */
export const PRODUCT_SCAN_LOOKUP_ERROR_MESSAGE = "品目の読み取り照合に失敗しました";

export type ProductScanLookup = (
  code: string,
  onResult: (product: ProductListRow | null) => void,
  onError: (message: string) => void,
) => void;

export function useProductScanLookup(): ProductScanLookup {
  // 直前の照合が終わるまで次の照合を待たせる(読んだ順を保つ)
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // 照合の途中(待ち・実行中)のコード
  const pendingRef = useRef<Set<string>>(new Set());

  return useCallback<ProductScanLookup>((rawCode, onResult, onError) => {
    const code = rawCode.trim();
    if (code === "" || pendingRef.current.has(code)) return;
    pendingRef.current.add(code);
    queueRef.current = queueRef.current.then(async () => {
      let product: ProductListRow | null;
      try {
        product = await lookupProductByScanCode(code);
      } catch (err: unknown) {
        pendingRef.current.delete(code);
        onError(err instanceof Error ? err.message : PRODUCT_SCAN_LOOKUP_ERROR_MESSAGE);
        return;
      }
      pendingRef.current.delete(code);
      onResult(product);
    });
  }, []);
}
