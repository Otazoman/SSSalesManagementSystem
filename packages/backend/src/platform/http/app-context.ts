import type { Context } from "hono";
import type { Env } from "../../types/env";

/**
 * 全ルーター共通のリクエストの型(Bindings のみ。Variables は持たない)。
 * ルーターごとに Variables を持つ場合は、そのルーターの近くで専用の型を作る。
 */
export type AppContext = Context<{ Bindings: Env }>;
