import { describe, it, expect, vi, beforeEach } from "vitest";

const logAuditEventMock = vi.fn(async () => {});
const writeAuditLogsMock = vi.fn(async () => {});

vi.mock("../audit/log-audit-event", () => ({ logAuditEvent: (...args: unknown[]) => logAuditEventMock(...args) }));
vi.mock("../audit/audit-logger", () => ({ writeAuditLogs: (...args: unknown[]) => writeAuditLogsMock(...args) }));
vi.mock("../db/create-db", () => ({ createDb: () => ({}) }));
const getSessionMock = vi.fn(async (..._args: unknown[]) => null as unknown);
vi.mock("../auth/get-session", () => ({ getSession: (...args: unknown[]) => getSessionMock(...args) }));

import { createRequestScope } from "./request-scope";
import { resolveOperatorEmployeeNumber } from "../repository/fallback-operator";
import { createDb } from "../db/create-db";
import { createTestRequestScope } from "./request-scope.test-helper";

function fakeContext() {
  const waitUntil = vi.fn();
  const c = { env: { DB: {} }, executionCtx: { waitUntil } } as any;
  return { c, waitUntil };
}

describe("RequestScope.recordAuditNow", () => {
  beforeEach(() => {
    logAuditEventMock.mockClear();
    writeAuditLogsMock.mockClear();
  });

  it("logAuditEvent を c と同じ引数で await し、waitUntil には登録しない", async () => {
    const { c, waitUntil } = fakeContext();
    const scope = createRequestScope(c, async () => "EMP");

    await scope.recordAuditNow("CREATE_X", "tbl", "R-1", null, { a: 1 });

    expect(logAuditEventMock).toHaveBeenCalledWith(c, "CREATE_X", "tbl", "R-1", null, { a: 1 });
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("logAuditEvent が完了するまで戻らない", async () => {
    const { c } = fakeContext();
    let finished = false;
    logAuditEventMock.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished = true;
    });
    const scope = createRequestScope(c, async () => "EMP");

    await scope.recordAuditNow("A", "t", "R");

    expect(finished).toBe(true);
  });

  it("logAuditEvent の失敗は呼び出し元へ伝わる", async () => {
    const { c } = fakeContext();
    logAuditEventMock.mockRejectedValueOnce(new Error("boom"));
    const scope = createRequestScope(c, async () => "EMP");

    await expect(scope.recordAuditNow("A", "t", "R")).rejects.toThrow("boom");
  });
});

describe("RequestScope.recordAuditsNow", () => {
  beforeEach(() => {
    logAuditEventMock.mockClear();
    writeAuditLogsMock.mockClear();
  });

  it("writeAuditLogs を c・entries で await する(強制フラグは渡さない)", async () => {
    const { c, waitUntil } = fakeContext();
    const scope = createRequestScope(c, async () => "EMP");
    const entries = [{ action: "A", tableName: "t", recordId: "1" }, { action: "A", tableName: "t", recordId: "2" }];

    await scope.recordAuditsNow(entries);

    expect(writeAuditLogsMock).toHaveBeenCalledWith(c, entries, undefined);
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("forceAuditEnabled を渡すと writeAuditLogs にそのまま渡す", async () => {
    const { c } = fakeContext();
    const scope = createRequestScope(c, async () => "EMP");

    await scope.recordAuditsNow([{ action: "A", tableName: "t", recordId: "1" }], false);

    expect(writeAuditLogsMock).toHaveBeenCalledWith(c, [{ action: "A", tableName: "t", recordId: "1" }], false);
  });
});

describe("createTestRequestScope の監査(await 版)", () => {
  beforeEach(() => {
    logAuditEventMock.mockClear();
    writeAuditLogsMock.mockClear();
  });

  it("recordAuditNow / recordAuditsNow は例外なく解決する(何もしない)", async () => {
    const scope = createTestRequestScope({ DB: {} } as any);
    await expect(scope.recordAuditNow("A", "t", "R")).resolves.toBeUndefined();
    await expect(scope.recordAuditsNow([{ action: "A", tableName: "t", recordId: "R" }])).resolves.toBeUndefined();
    expect(logAuditEventMock).not.toHaveBeenCalled();
    expect(writeAuditLogsMock).not.toHaveBeenCalled();
  });
});

describe("RequestScope.session(段階1の追加)", () => {
  beforeEach(() => {
    getSessionMock.mockClear();
  });

  it("getSession(c) を呼び出し、結果をそのまま返す", async () => {
    const { c } = fakeContext();
    const session = { userId: "u1", employeeNumber: "E1", isAuditEnabled: true, exp: 1 };
    getSessionMock.mockResolvedValueOnce(session);
    const scope = createRequestScope(c, async () => "EMP");

    await expect(scope.session()).resolves.toBe(session);
    expect(getSessionMock).toHaveBeenCalledWith(c);
  });

  it("同じリクエストの中では getSession を1回だけ呼ぶ(結果も同じ)", async () => {
    const { c } = fakeContext();
    getSessionMock.mockResolvedValue(null);
    const scope = createRequestScope(c, async () => "EMP");

    const [a, b] = await Promise.all([scope.session(), scope.session()]);
    await scope.session();

    expect(a).toBeNull();
    expect(b).toBeNull();
    expect(getSessionMock).toHaveBeenCalledTimes(1);
  });

  it("呼ばれるまで getSession を呼ばない", () => {
    const { c } = fakeContext();
    createRequestScope(c, async () => "EMP");
    expect(getSessionMock).not.toHaveBeenCalled();
  });
});

describe("RequestScope.requestUrl / requestHeader(段階1の追加)", () => {
  it("requestUrl は c.req.url をそのまま返す(読んだ時点の値)", () => {
    const c = { env: { DB: {} }, req: { url: "https://example.test/api/x?y=1" }, executionCtx: { waitUntil: vi.fn() } } as any;
    const scope = createRequestScope(c, async () => "EMP");
    expect(scope.requestUrl).toBe("https://example.test/api/x?y=1");
  });

  it("requestHeader は c.req.header(name) を渡す", () => {
    const header = vi.fn((name: string) => (name === "CF-Connecting-IP" ? "203.0.113.1" : undefined));
    const c = { env: { DB: {} }, req: { header }, executionCtx: { waitUntil: vi.fn() } } as any;
    const scope = createRequestScope(c, async () => "EMP");

    expect(scope.requestHeader("CF-Connecting-IP")).toBe("203.0.113.1");
    expect(scope.requestHeader("X-Missing")).toBeUndefined();
    expect(header).toHaveBeenCalledWith("CF-Connecting-IP");
  });

  it("テスト用の scope は opts の値を返す(既定は null・http://localhost/・ヘッダー無し)", async () => {
    const plain = createTestRequestScope({ DB: {} } as any);
    expect(await plain.session()).toBeNull();
    expect(plain.requestUrl).toBe("http://localhost/");
    expect(plain.requestHeader("CF-Connecting-IP")).toBeUndefined();

    const custom = createTestRequestScope({ DB: {} } as any, {
      session: { userId: "u1" } as any,
      requestUrl: "https://t.test/",
      headers: { "CF-Connecting-IP": "198.51.100.2" },
    });
    expect(await custom.session()).toEqual({ userId: "u1" });
    expect(custom.requestUrl).toBe("https://t.test/");
    expect(custom.requestHeader("cf-connecting-ip")).toBe("198.51.100.2");
  });
});

describe("RequestScope.hasExecutionContext / waitUntil(段階1の追加)", () => {
  it("executionCtx があれば hasExecutionContext は true で、waitUntil は c.executionCtx に渡す", () => {
    const { c, waitUntil } = fakeContext();
    const scope = createRequestScope(c, async () => "EMP");
    const p = Promise.resolve();

    expect(scope.hasExecutionContext).toBe(true);
    scope.waitUntil(p);
    expect(waitUntil).toHaveBeenCalledWith(p);
  });

  it("executionCtx が無い(取得で例外)時は hasExecutionContext が false", () => {
    const c = {
      env: { DB: {} },
      get executionCtx() {
        throw new Error("This context has no ExecutionContext");
      },
    } as any;
    const scope = createRequestScope(c, async () => "EMP");
    expect(scope.hasExecutionContext).toBe(false);
  });

  it("テスト用の scope は executionCtx 無し扱い(waitUntil は例外)", () => {
    const scope = createTestRequestScope({ DB: {} } as any);
    expect(scope.hasExecutionContext).toBe(false);
    expect(() => scope.waitUntil(Promise.resolve())).toThrow();
  });
});

describe("createRequestScope の操作者(ルーターと同じ解決)", () => {
  it("操作者は resolveOperatorEmployeeNumber(セッション優先)で解決する", async () => {
    const { c } = fakeContext();
    getSessionMock.mockResolvedValueOnce({ employeeNumber: "SESSION-EMP" });
    const scope = createRequestScope(c, () => resolveOperatorEmployeeNumber(c, createDb(c.env.DB)));
    await expect(scope.operatorId()).resolves.toBe("SESSION-EMP");
  });
});
