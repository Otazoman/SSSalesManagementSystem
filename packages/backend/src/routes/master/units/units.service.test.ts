import { describe, it, expect, vi } from "vitest";
import { UnitsService, type UnitsServiceRepository } from "./units.service";
import type { RequestScope } from "../../../platform/http/request-scope";
import type { AppDb } from "../../../db/create-db";
import { BadRequestError, NotFoundError } from "../../../platform/http/http-error";

// 19-07 案B・19-08 案C の確認: service を、DB・Hono の Context を使わず、偽物のリポジトリと偽物のリクエストの入れ物(コンストラクタで渡す)で直接テストする。

/** 設定(KV)の偽物。承認機能の有効・無効だけを返す */
function fakeKv(approvalEnabled: boolean): KVNamespace {
  const config = JSON.stringify({ is_unit_approval_enabled: approvalEnabled });
  return { get: async () => config } as unknown as KVNamespace;
}

function fakeScope(opts: { approvalEnabled?: boolean; operatorId?: string; formData?: FormData } = {}) {
  const scope = {
    env: { COMPANY_SETTINGS: fakeKv(opts.approvalEnabled ?? false) },
    // importCsv の書き込みは偽物のリポジトリが記録しないため、commit は db を使わない(空の batch は実行しない)
    db: {} as AppDb,
    operatorId: vi.fn(async () => opts.operatorId ?? "EMP-TEST"),
    readFormData: vi.fn(async () => opts.formData ?? new FormData()),
    recordAudit: vi.fn(),
  };
  return scope as typeof scope & RequestScope;
}

/** 偽物のリポジトリ。必要なメソッドだけを vi.fn で持つ */
function fakeRepo(overrides: Partial<Record<keyof UnitsServiceRepository, unknown>> = {}) {
  const repo = {
    getAllUnits: vi.fn(async () => []),
    getUnitsPage: vi.fn(async () => []),
    countUnits: vi.fn(async () => 0),
    findUnitByCode: vi.fn(async () => null),
    createUnit: vi.fn(async () => {}),
    updateStatus: vi.fn(async () => {}),
    updateUnit: vi.fn(async () => {}),
    deleteUnit: vi.fn(async () => {}),
    findExistingCodes: vi.fn(async () => new Set<string>()),
    findExistingStatusByCodes: vi.fn(async () => new Map<string, string | null>()),
    upsertUnitFromCsv: vi.fn(async () => {}),
    ...overrides,
  };
  return repo;
}

function csvForm(text: string): FormData {
  const fd = new FormData();
  fd.append("file", new File([text], "units.csv", { type: "text/csv" }));
  return fd;
}

describe("UnitsService.registerUnit(偽物のリポジトリ)", () => {
  it("操作者と承認フラグ由来の状態で作成し、監査ログを記録する(DB は偽物)", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({ operatorId: "EMP-A" });
    const service = new UnitsService(repo, scope);

    const result = await service.registerUnit({ code: "BOX", name: "箱" } as never);

    expect(result).toEqual({ status: "active" });
    expect(repo.createUnit).toHaveBeenCalledWith({ code: "BOX", name: "箱" }, "EMP-A", expect.any(Date), "active");
    expect(scope.recordAudit).toHaveBeenCalledWith("CREATE_UNIT", "master_units", "BOX", null, {
      code: "BOX",
      name: "箱",
      status: "active",
    });
  });

  it("承認機能が有効なら temporary で作る(クライアントの送信値は使わない)", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({ approvalEnabled: true });
    const service = new UnitsService(repo, scope);

    const result = await service.registerUnit({ code: "BOX", name: "箱", status: "active" } as never);

    expect(result).toEqual({ status: "temporary" });
    expect(repo.createUnit.mock.calls[0][3]).toBe("temporary");
  });

  it("重複などでリポジトリが失敗したら 400 にし、監査ログは記録しない", async () => {
    const repo = fakeRepo({ createUnit: vi.fn(async () => { throw new Error("UNIQUE"); }) });
    const scope = fakeScope();
    const service = new UnitsService(repo, scope);

    await expect(service.registerUnit({ code: "BOX", name: "箱" } as never)).rejects.toBeInstanceOf(BadRequestError);
    expect(scope.recordAudit).not.toHaveBeenCalled();
  });
});

describe("UnitsService.updateUnit / suspendUnit / deleteUnit(偽物のリポジトリ)", () => {
  it("存在しない単位の更新は NotFound で、更新しない", async () => {
    const repo = fakeRepo();
    const scope = fakeScope();
    await expect(new UnitsService(repo, scope).updateUnit("NOPE", { name: "x", status: "active" } as never))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(repo.updateUnit).not.toHaveBeenCalled();
  });

  it("更新は、変更前の値を監査ログに渡す", async () => {
    const old = { code: "BOX", name: "箱", status: "active" };
    const repo = fakeRepo({ findUnitByCode: vi.fn(async () => old) });
    const scope = fakeScope({ operatorId: "EMP-B" });

    await new UnitsService(repo, scope).updateUnit("BOX", { name: "箱(改)", status: "active" } as never);

    expect(repo.updateUnit).toHaveBeenCalledWith("BOX", { name: "箱(改)", status: "active" }, "EMP-B", expect.any(Date));
    expect(scope.recordAudit).toHaveBeenCalledWith("UPDATE_UNIT", "master_units", "BOX", old, {
      code: "BOX",
      name: "箱(改)",
    });
  });

  it("無効化されていない単位は削除拒否(400)で、削除しない", async () => {
    const repo = fakeRepo({ findUnitByCode: vi.fn(async () => ({ code: "BOX", name: "箱", status: "active" })) });
    const scope = fakeScope();
    await expect(new UnitsService(repo, scope).deleteUnit("BOX")).rejects.toBeInstanceOf(BadRequestError);
    expect(repo.deleteUnit).not.toHaveBeenCalled();
  });

  it("無効化済みの単位は削除し、監査ログを記録する", async () => {
    const old = { code: "BOX", name: "箱", status: "suspended" };
    const repo = fakeRepo({ findUnitByCode: vi.fn(async () => old) });
    const scope = fakeScope();
    await new UnitsService(repo, scope).deleteUnit("BOX");
    expect(repo.deleteUnit).toHaveBeenCalledWith("BOX");
    expect(scope.recordAudit).toHaveBeenCalledWith("DELETE_UNIT", "master_units", "BOX", old, null);
  });

  it("無効化は suspended に更新し、監査ログを記録する", async () => {
    const old = { code: "BOX", name: "箱", status: "active" };
    const repo = fakeRepo({ findUnitByCode: vi.fn(async () => old) });
    const scope = fakeScope({ operatorId: "EMP-C" });
    await new UnitsService(repo, scope).suspendUnit("BOX");
    expect(repo.updateStatus).toHaveBeenCalledWith("BOX", "suspended", "EMP-C", expect.any(Date));
    expect(scope.recordAudit).toHaveBeenCalledWith("SUSPEND_UNIT", "master_units", "BOX", old, {
      code: "BOX",
      status: "suspended",
    });
  });
});

describe("UnitsService.importCsv(偽物のリポジトリ・偽物のリクエストの入れ物)", () => {
  it("承認機能が有効な時も断らず、新規は CSV の状態を無視して仮登録で書く(件数を返す)", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({
      approvalEnabled: true,
      operatorId: "EMP-E",
      formData: csvForm("code,name,status\nBOX,箱,active\nKG,キログラム,suspended\n"),
    });

    const count = await new UnitsService(repo, scope).importCsv();

    expect(count).toBe(2);
    expect(scope.readFormData).toHaveBeenCalled();
    expect(repo.upsertUnitFromCsv).toHaveBeenNthCalledWith(
      1,
      { code: "BOX", name: "箱", status: "temporary" },
      false,
      "EMP-E",
      expect.any(Date),
    );
    expect(repo.upsertUnitFromCsv).toHaveBeenNthCalledWith(
      2,
      { code: "KG", name: "キログラム", status: "temporary" },
      false,
      "EMP-E",
      expect.any(Date),
    );
    expect(repo.findExistingCodes).not.toHaveBeenCalled();
  });

  it("承認機能が有効で、CSV に status 列が無くても仮登録で書く", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({ approvalEnabled: true, formData: csvForm("code,name\nBOX,箱\n") });

    await new UnitsService(repo, scope).importCsv();

    expect(repo.upsertUnitFromCsv.mock.calls[0][0]).toEqual({ code: "BOX", name: "箱", status: "temporary" });
  });

  it("ファイルが無ければ 400", async () => {
    const scope = fakeScope({ formData: new FormData() });
    await expect(new UnitsService(fakeRepo(), scope).importCsv()).rejects.toBeInstanceOf(BadRequestError);
  });

  it("新規は承認フラグ由来の状態、既存は CSV の状態(空欄なら今のまま)で書き込み、件数を返す", async () => {
    const repo = fakeRepo({
      findExistingCodes: vi.fn(async () => new Set(["PCS"])),
    });
    const scope = fakeScope({ operatorId: "EMP-D", formData: csvForm("code,name,status\nBOX,箱,\nPCS,個,suspended\n") });

    const count = await new UnitsService(repo, scope).importCsv();

    expect(count).toBe(2);
    expect(repo.upsertUnitFromCsv).toHaveBeenNthCalledWith(
      1,
      { code: "BOX", name: "箱", status: "active" },
      false,
      "EMP-D",
      expect.any(Date),
    );
    expect(repo.upsertUnitFromCsv).toHaveBeenNthCalledWith(
      2,
      { code: "PCS", name: "個", status: "suspended" },
      true,
      "EMP-D",
      expect.any(Date),
    );
    expect(scope.recordAudit).toHaveBeenCalledWith("IMPORT_UNITS_CSV", "master_units", "BULK_2", null, { count: 2 });
  });

  it("承認機能が有効で、有効な行が無ければ 0 を返し、既存の確認もしない", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({ approvalEnabled: true, formData: csvForm("code,name\n,\n") });
    expect(await new UnitsService(repo, scope).importCsv()).toBe(0);
    expect(repo.findExistingStatusByCodes).not.toHaveBeenCalled();
    expect(repo.upsertUnitFromCsv).not.toHaveBeenCalled();
  });

  it("有効な行が無ければ 0 を返し、書き込まない", async () => {
    const repo = fakeRepo();
    const scope = fakeScope({ formData: csvForm("code,name\n,\n") });
    expect(await new UnitsService(repo, scope).importCsv()).toBe(0);
    expect(repo.upsertUnitFromCsv).not.toHaveBeenCalled();
    expect(scope.recordAudit).not.toHaveBeenCalled();
  });
});

describe("UnitsService.getUnitsPage(偽物のリポジトリ)", () => {
  it("データと件数を、ページ情報つきの一覧の形にまとめる", async () => {
    const repo = fakeRepo({
      getUnitsPage: vi.fn(async () => [{ code: "BOX" }]),
      countUnits: vi.fn(async () => 1),
    });
    const scope = fakeScope();
    const result = await new UnitsService(repo, scope).getUnitsPage({ page: 1, limit: 10 } as never, "active");
    expect(repo.getUnitsPage).toHaveBeenCalledWith({ page: 1, limit: 10 }, "active", undefined);
    expect(repo.countUnits).toHaveBeenCalledWith("active");
    expect(result).toMatchObject({ data: [{ code: "BOX" }] });
  });
});
