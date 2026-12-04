import { progressRouter } from "./index";
import { describeScreenPermissionMap, type ScreenPermissionRouterSpec } from "../../../test/support/screen-permission-map";

// TSK-008 段階7: 進捗確認の書き込みの API が、対応表(docs/architecture/backend.md の「業務 API の権限」)どおりの画面の権限を確かめていることを固定する。
// 工程ごとの担当の設定(/stage-owners)の書き込みは管理者専用(platform/auth/guard-admin-apis.ts)のため対象外

const ROUTERS: ScreenPermissionRouterSpec[] = [
  {
    name: "/api/progress",
    router: progressRouter,
    resource: "progress_overview",
    routes: [["PUT", "/case-assignment", "update"]],
  },
];

describeScreenPermissionMap("TSK-008 段階7: 進捗確認の書き込みの API の画面の権限", ROUTERS);
