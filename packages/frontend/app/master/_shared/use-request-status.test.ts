import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiFetch } from "../../_shared/hooks/use-api-fetch";
import { pickEditRequestType, shouldUseRegisterRequest } from "./use-request-status";

vi.mock("../../_shared/hooks/use-api-fetch", () => ({
  apiFetch: vi.fn(),
}));

describe("shouldUseRegisterRequest", () => {
  it("行の状態が仮登録でなければ常にUPDATE(false)", () => {
    expect(shouldUseRegisterRequest("active", { hasRequest: false, status: null })).toBe(false);
    expect(shouldUseRegisterRequest("suspended", { hasRequest: false, status: null })).toBe(false);
  });

  it("読み込み中(最新申請が不明)はUPDATE(false)", () => {
    expect(shouldUseRegisterRequest("temporary", null)).toBe(false);
  });

  it("申請が一度も無い仮登録行はREGISTER(true)", () => {
    expect(shouldUseRegisterRequest("temporary", { hasRequest: false, status: null })).toBe(true);
  });

  it("最新がREGISTERで差戻し・取消など未承認・審査中でなければREGISTER(true)", () => {
    expect(
      shouldUseRegisterRequest("temporary", {
        hasRequest: true,
        status: "REMANDED",
        requestType: "REGISTER",
      }),
    ).toBe(true);
    expect(
      shouldUseRegisterRequest("temporary", {
        hasRequest: true,
        status: "CANCELED",
        requestType: "REGISTER",
      }),
    ).toBe(true);
  });

  it("最新がREGISTERでも審査中・承認済みならUPDATE(false)", () => {
    expect(
      shouldUseRegisterRequest("temporary", {
        hasRequest: true,
        status: "PENDING",
        requestType: "REGISTER",
      }),
    ).toBe(false);
    expect(
      shouldUseRegisterRequest("temporary", {
        hasRequest: true,
        status: "APPROVED",
        requestType: "REGISTER",
      }),
    ).toBe(false);
  });

  it("最新がUPDATEならUPDATE(false)", () => {
    expect(
      shouldUseRegisterRequest("temporary", {
        hasRequest: true,
        status: "REMANDED",
        requestType: "UPDATE",
      }),
    ).toBe(false);
  });
});

describe("pickEditRequestType", () => {
  const URL = "/api/workflow-tasks/request-status/ID-1?targetType=master_accounts";
  const mockedApiFetch = vi.mocked(apiFetch);

  beforeEach(() => {
    mockedApiFetch.mockReset();
  });

  it("仮登録以外は申請状態を読まずUPDATE", async () => {
    await expect(pickEditRequestType("active", URL)).resolves.toBe("UPDATE");
    expect(mockedApiFetch).not.toHaveBeenCalled();
  });

  it("仮登録で申請が一度も無ければREGISTER。応答がnullでも申請なし扱い", async () => {
    mockedApiFetch.mockResolvedValueOnce({ hasRequest: false, status: null });
    await expect(pickEditRequestType("temporary", URL)).resolves.toBe("REGISTER");
    expect(mockedApiFetch).toHaveBeenCalledWith(URL, expect.any(Object));

    mockedApiFetch.mockResolvedValueOnce(null);
    await expect(pickEditRequestType("temporary", URL)).resolves.toBe("REGISTER");
  });

  it("仮登録で最新がREGISTERの差戻しならREGISTER、承認済み・審査中ならUPDATE", async () => {
    mockedApiFetch.mockResolvedValueOnce({ hasRequest: true, status: "REMANDED", requestType: "REGISTER" });
    await expect(pickEditRequestType("temporary", URL)).resolves.toBe("REGISTER");

    mockedApiFetch.mockResolvedValueOnce({ hasRequest: true, status: "PENDING", requestType: "REGISTER" });
    await expect(pickEditRequestType("temporary", URL)).resolves.toBe("UPDATE");
  });
});
