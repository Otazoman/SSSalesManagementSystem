// TSK-019: NotificationSettingsForm のテスト(通知方法の切替・Slack選択時の必須チェック・保存の送信と結果表示)
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NotificationSettingsForm } from "./NotificationSettingsForm";

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function submitForm() {
  fireEvent.submit(screen.getByRole("button", { name: "通知設定を保存する" }).closest("form") as HTMLFormElement);
}

function slackIdInput() {
  return screen.getByPlaceholderText(/Slackプロフィール/) as HTMLInputElement;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NotificationSettingsForm: 表示", () => {
  it("初期値の通知方法と SlackメンバーID を反映する", () => {
    render(
      <NotificationSettingsForm initialSlackUserId="U012AB3CD" initialNotificationChannel="slack" />,
    );

    expect(screen.getByRole("radio", { name: "Slack" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "メール" })).not.toBeChecked();
    expect(slackIdInput()).toHaveValue("U012AB3CD");
  });

  it("初期値が無いときは SlackメンバーID を空にする", () => {
    render(<NotificationSettingsForm initialSlackUserId={null} initialNotificationChannel="email" />);

    expect(screen.getByRole("radio", { name: "メール" })).toBeChecked();
    expect(slackIdInput()).toHaveValue("");
  });
});

describe("NotificationSettingsForm: 送信", () => {
  it("通知方法を Slack にしてメンバーIDが空のときは送信せずエラーを出す", () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    render(<NotificationSettingsForm initialSlackUserId={null} initialNotificationChannel="email" />);

    fireEvent.click(screen.getByRole("radio", { name: "Slack" }));
    fireEvent.change(slackIdInput(), { target: { value: "   " } });
    submitForm();

    expect(
      screen.getByText("通知方法を「Slack」にする場合はSlackメンバーIDの入力が必要です"),
    ).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("成功時は PUT で通知方法と trim 済みのメンバーIDを送り、完了メッセージを出す", async () => {
    const spy = vi.fn<FetchMock>(async () => jsonResponse({ success: true }));
    vi.stubGlobal("fetch", spy);
    render(<NotificationSettingsForm initialSlackUserId={null} initialNotificationChannel="email" />);

    fireEvent.click(screen.getByRole("radio", { name: "Slack" }));
    fireEvent.change(slackIdInput(), { target: { value: " U012AB3CD " } });
    submitForm();

    expect(await screen.findByText("通知設定を更新しました")).toBeInTheDocument();
    const call = spy.mock.calls[0];
    expect(String(call[0])).toBe("/api/auth/profile/notification-settings");
    expect(call[1]).toMatchObject({ method: "PUT", credentials: "include" });
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      slackUserId: "U012AB3CD",
      notificationChannel: "slack",
    });
  });

  it("メール通知でメンバーIDが空のときは slackUserId を null で送る", async () => {
    const spy = vi.fn<FetchMock>(async () => jsonResponse({ success: true }));
    vi.stubGlobal("fetch", spy);
    render(<NotificationSettingsForm initialSlackUserId="U012AB3CD" initialNotificationChannel="slack" />);

    fireEvent.click(screen.getByRole("radio", { name: "メール" }));
    fireEvent.change(slackIdInput(), { target: { value: "" } });
    submitForm();

    expect(await screen.findByText("通知設定を更新しました")).toBeInTheDocument();
    const call = spy.mock.calls[0];
    expect(JSON.parse(String(call[1]?.body))).toEqual({
      slackUserId: null,
      notificationChannel: "email",
    });
  });

  it("サーバーがエラーを返したら、そのメッセージを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn<FetchMock>(async () => jsonResponse({ message: "保存できませんでした" }, 400)));
    render(<NotificationSettingsForm initialSlackUserId={null} initialNotificationChannel="email" />);

    submitForm();

    expect(await screen.findByText("保存できませんでした")).toBeInTheDocument();
    expect(screen.queryByText("通知設定を更新しました")).not.toBeInTheDocument();
  });

  it("保存中は保存ボタンが無効になる", async () => {
    let resolveFetch: (value: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    render(<NotificationSettingsForm initialSlackUserId={null} initialNotificationChannel="email" />);

    submitForm();

    expect(screen.getByRole("button", { name: "通知設定を保存する" })).toBeDisabled();
    resolveFetch(jsonResponse({ success: true }));
    expect(await screen.findByText("通知設定を更新しました")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "通知設定を保存する" })).not.toBeDisabled();
  });
});
