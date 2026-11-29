import { env } from "cloudflare:test";
import type { Env } from "../../src/types/env";

/**
 * TSK-016: 1回のリクエストで D1 を何回使ったかを数えるテスト用の env。
 * Cloudflare の無料プランは、1回の呼び出しで D1 を使えるのが50回まで(db.batch() はまとめて1回と数える)。
 * 取込・一括の処理で、行数・件数を増やしても回数が増えないことを確かめるのに使う:
 *   const counter = queryCountingEnv();
 *   await router.request(url, init, counter.env, ctx);
 *   expect(counter.count).toBe(...);
 * 数えるのは、文の実行(run・all・first・raw)、db.batch()、db.exec() をそれぞれ1回。全ての D1 の binding を合わせて数える
 */
type D1Binding = Env["DB"];
const D1_BINDINGS = ["DB", "DB_LOG", "DB_OTP", "DB_JOURNAL", "DB_DEALS", "DB_UI"] as const;
const EXECUTE_METHODS = new Set(["run", "all", "first", "raw"]);

export interface QueryCountingEnv {
  env: Env;
  /** 数えた回数 */
  readonly count: number;
  /** 回数を0に戻す */
  reset(): void;
}

export function queryCountingEnv(base: Env = env as unknown as Env): QueryCountingEnv {
  let count = 0;
  const statementTarget = new WeakMap<object, unknown>();

  const wrapStatement = (statement: object): object => {
    const proxy = new Proxy(statement, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (typeof prop === "string" && EXECUTE_METHODS.has(prop)) {
          return (...args: unknown[]) => {
            count++;
            return value.apply(target, args);
          };
        }
        if (prop === "bind") return (...args: unknown[]) => wrapStatement(value.apply(target, args));
        return value.bind(target);
      },
    });
    statementTarget.set(proxy, statement);
    return proxy;
  };

  const wrapDatabase = (database: D1Binding): D1Binding =>
    new Proxy(database, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "prepare") return (...args: unknown[]) => wrapStatement(value.apply(target, args));
        if (prop === "batch") {
          return (statements: object[]) => {
            count++;
            return value.call(target, statements.map((s) => statementTarget.get(s) ?? s));
          };
        }
        if (prop === "exec") {
          return (...args: unknown[]) => {
            count++;
            return value.apply(target, args);
          };
        }
        return value.bind(target);
      },
    });

  const counted = { ...base } as Record<string, unknown>;
  for (const name of D1_BINDINGS) {
    const database = (base as unknown as Record<string, D1Binding | undefined>)[name];
    if (database) counted[name] = wrapDatabase(database);
  }

  return {
    env: counted as unknown as Env,
    get count() {
      return count;
    },
    reset() {
      count = 0;
    },
  };
}
