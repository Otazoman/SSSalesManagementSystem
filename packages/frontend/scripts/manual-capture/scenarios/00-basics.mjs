// はじめに(docs/manual/basics/)のキャプチャ。ログイン・ダッシュボード・メニュー・プロフィール・スマートフォン表示。
// 初回のパスワード変更・初回の管理者登録は、通常の操作では開けないため、API の応答を stubApi で決めて画面を出す(送信はしない)。
import { stubApi } from "../lib/scenario-helpers.mjs";

export const category = "basics";

// 初回のパスワード変更の画面に出す見本の利用者(実在の利用者の名前は写さない)
const SAMPLE_PROFILE_MUST_CHANGE = {
  id: "sample-user",
  employeeNumber: "0001",
  name: "鈴木 一郎",
  roleId: "employee",
  deptName: "営業部",
  companyName: "サンプル 販売管理",
  permissions: [],
  departments: [],
  slackUserId: null,
  notificationChannel: "email",
  loginOtpEnabled: false,
  loginOtpRequired: false,
  mustChangePassword: true,
};

export default [
  { id: "login", title: "ログイン画面", path: "/login", anonymous: true, steps: (h) => h.shot("screen", { fullPage: false }) },
  { id: "forgot-password", title: "パスワードを忘れた場合", path: "/forgot-password", anonymous: true, steps: (h) => h.shot("screen", { fullPage: false }) },
  {
    // 初回のパスワード変更(プロフィールの mustChangePassword が true の時に移される画面)
    id: "force-password-change",
    title: "初回のパスワード変更",
    path: "/force-password-change",
    anonymous: true,
    stubs: (page) => stubApi(page, "/api/auth/profile", SAMPLE_PROFILE_MUST_CHANGE),
    steps: (h) => h.shot("screen", { fullPage: false }),
  },
  {
    // 初回の管理者登録(ユーザーが1人もいない時だけ開く画面)。ユーザー数の応答を 0 人にする
    id: "setup-init-admin",
    title: "初回の管理者登録",
    path: "/setup-init-admin",
    anonymous: true,
    stubs: (page) => stubApi(page, "/api/users/count", { totalUsers: 0 }),
    steps: (h) => h.shot("screen", { fullPage: false }),
  },
  { id: "dashboard", title: "ダッシュボード", path: "/dashboard", steps: (h) => h.shot("screen", { fullPage: false }) },
  { id: "profile", title: "プロフィール", path: "/profile", steps: (h) => h.shot("screen") },
  {
    id: "phone-menu",
    title: "スマートフォンでのメニュー",
    path: "/dashboard",
    viewport: "phone",
    steps: async (h) => {
      await h.shot("dashboard", { fullPage: false });
      const menuButton = h.page.getByRole("button", { name: /メニュー|☰/ }).first();
      if (await menuButton.isVisible().catch(() => false)) {
        await menuButton.click();
        await h.settle();
        await h.shot("drawer", { fullPage: false });
      } else {
        h.note("スマートフォン表示でメニューボタンが見つからない");
      }
    },
  },
];
