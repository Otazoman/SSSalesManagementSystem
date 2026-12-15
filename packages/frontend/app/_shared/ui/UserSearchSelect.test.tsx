import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { SwrTestWrapper } from "../data/swr-test-wrapper";
import { UserSearchSelect, userLabel, userSearchUrl } from "./UserSearchSelect";
import type { UserListRow } from "../types/master-rows";
import { resetMasterRowBatchForTests } from "../hooks/master-row-batch";

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** 内部の id(U-…)と従業員番号(E…)は別。欄の値は従業員番号 */
function user(employeeNumber: string, name: string): UserListRow {
  return {
    id: `U-${employeeNumber}`, employeeNumber, name, email: `${employeeNumber}@example.test`, isActive: true,
    slackUserId: null, notificationChannel: "email", loginOtpEnabled: false, relations: [],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetMasterRowBatchForTests();
});

function UserHost({ initial = "", onChangeSpy, ...filters }: { initial?: string; onChangeSpy?: (row: UserListRow | null) => void; status?: "active" | "all"; departmentId?: string; roleId?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="user-select">担当者</label>
      <UserSearchSelect
        id="user-select"
        value={value}
        onChange={(row) => {
          onChangeSpy?.(row);
          setValue(row?.employeeNumber ?? "");
        }}
        {...filters}
      />
      <output data-testid="current-value">{value}</output>
    </>
  );
}

function mockFetch(handler: (url: URL) => unknown) {
  const spy = vi.fn(async (input: RequestInfo | URL) => jsonResponse(handler(new URL(String(input), "http://localhost"))));
  vi.stubGlobal("fetch", spy);
  return spy;
}

function userListUrls(spy: { mock: { calls: unknown[][] } }): URL[] {
  return spy.mock.calls.map((c) => new URL(String(c[0]), "http://localhost")).filter((u) => u.pathname === "/api/users");
}

describe("userSearchUrl(候補の一覧の URL)", () => {
  it("keyword・status・page・limit=20・従業員番号の昇順を付ける。状態の既定は active", () => {
    const url = new URL(userSearchUrl("E0", {}, 2), "http://localhost");
    expect(url.pathname).toBe("/api/users");
    expect(url.searchParams.get("keyword")).toBe("E0");
    expect(url.searchParams.get("status")).toBe("active");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.get("sortBy")).toBe("employeeNumber");
    expect(url.searchParams.get("sortOrder")).toBe("asc");
  });

  it("部署・ロールは指定された時だけ付ける", () => {
    const none = new URL(userSearchUrl("", {}), "http://localhost");
    expect(none.searchParams.has("departmentId")).toBe(false);
    expect(none.searchParams.has("roleId")).toBe(false);

    const filtered = new URL(userSearchUrl("", { status: "all", departmentId: "D1", roleId: "R1" }, 4), "http://localhost");
    expect(filtered.searchParams.get("status")).toBe("all");
    expect(filtered.searchParams.get("departmentId")).toBe("D1");
    expect(filtered.searchParams.get("roleId")).toBe("R1");
    expect(filtered.searchParams.get("page")).toBe("4");
  });
});

describe("userLabel", () => {
  it("表示名は「氏名(社員番号)」", () => {
    expect(userLabel(user("E001", "在庫太郎"))).toBe("在庫太郎(E001)");
  });
});

describe("UserSearchSelect(ユーザーの候補検索)", () => {
  it("入力すると、有効なユーザーを keyword で読む(status=active・limit=20・従業員番号の昇順)", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/users" ? [user("E001", "在庫太郎")] : []));
    const user$ = userEvent.setup();
    render(<UserHost />, { wrapper: SwrTestWrapper });

    await user$.type(screen.getByLabelText("担当者"), "E0");

    expect(await screen.findByRole("option", { name: "在庫太郎(E001)" })).toBeInTheDocument();
    const typed = userListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "E0");
    expect(typed).toHaveLength(1);
    expect(typed[0].searchParams.get("status")).toBe("active");
    expect(typed[0].searchParams.get("limit")).toBe("20");
    expect(typed[0].searchParams.get("sortBy")).toBe("employeeNumber");
    expect(typed[0].searchParams.has("departmentId")).toBe(false);
    expect(typed[0].searchParams.has("roleId")).toBe(false);
  });

  it("部署とロールを渡すと、その絞り込みを候補の読み込みに付ける", async () => {
    const fetchSpy = mockFetch(() => []);
    const user$ = userEvent.setup();
    render(<UserHost departmentId="D1" roleId="R2" status="all" />, { wrapper: SwrTestWrapper });

    await user$.type(screen.getByLabelText("担当者"), "E");
    await screen.findByText("該当なし");
    const typed = userListUrls(fetchSpy).filter((u) => u.searchParams.get("keyword") === "E");
    expect(typed[0].searchParams.get("departmentId")).toBe("D1");
    expect(typed[0].searchParams.get("roleId")).toBe("R2");
    expect(typed[0].searchParams.get("status")).toBe("all");
  });

  it("候補を選ぶと、値は従業員番号(内部の id ではない)で返る", async () => {
    mockFetch((url) => (url.pathname === "/api/users" ? [user("E001", "在庫太郎")] : []));
    const onChange = vi.fn();
    const user$ = userEvent.setup();
    render(<UserHost onChangeSpy={onChange} />, { wrapper: SwrTestWrapper });

    await user$.type(screen.getByLabelText("担当者"), "E");
    await user$.click(await screen.findByRole("option", { name: "在庫太郎(E001)" }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ employeeNumber: "E001" }));
    expect(screen.getByTestId("current-value")).toHaveTextContent("E001");
  });

  it("選択中の値は従業員番号で by-ids を読み、行(内部の id と違う)を従業員番号で照らし合わせて名前を出す", async () => {
    const fetchSpy = mockFetch((url) => (url.pathname === "/api/users/by-ids" ? [user("E001", "在庫太郎")] : []));
    render(<UserHost initial="E001" />, { wrapper: SwrTestWrapper });

    expect(await screen.findByDisplayValue("在庫太郎(E001)")).toBeInTheDocument();
    const byIds = fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/users/by-ids"));
    expect(byIds).toEqual(["/api/users/by-ids?ids=E001"]);
  });
});
