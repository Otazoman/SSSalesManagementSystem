import { describe, it, expect, vi, beforeEach } from "vitest";

const logAuditEventMock = vi.fn(async () => {});
const writeAuditLogsMock = vi.fn(async () => {});

vi.mock("../audit/log-audit-event", () => ({ logAuditEvent: (...args: unknown[]) => logAuditEventMock(...args) }));
vi.mock("../audit/audit-logger", () => ({ writeAuditLogs: (...args: unknown[]) => writeAuditLogsMock(...args) }));
vi.mock("../db/create-db", () => ({ createDb: () => ({}) }));

import { createRequestScope } from "./request-scope";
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
