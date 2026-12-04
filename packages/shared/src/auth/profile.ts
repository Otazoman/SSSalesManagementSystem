import * as v from "valibot";

// GET /api/auth/profile の応答(ログイン中のユーザーのプロフィール)。
// 承認機能のスイッチ(workflowFlags の約32個の boolean)は、object の中に追加で入る(v.object は未知のキーを許すため、ここでは列挙しない)

export const authProfileResponseSchema = v.object({
  id: v.string(),
  employeeNumber: v.string(),
  name: v.string(),
  roleId: v.string(),
  deptName: v.string(),
  companyName: v.string(),
  permissions: v.array(v.string()),
  departments: v.array(
    v.object({
      surrogateId: v.string(),
      id: v.string(),
      name: v.string(),
    }),
  ),
  slackUserId: v.nullable(v.string()),
  notificationChannel: v.string(),
  loginOtpEnabled: v.boolean(),
  loginOtpRequired: v.boolean(),
  mustChangePassword: v.boolean(),
});
