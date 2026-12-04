import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { WorkflowFlags } from "../../workflow-engine/settings";

// 認証の処理の結果(HTTP の状態コードと応答の本文)。status は Hono の c.json に渡せる状態コードに限る(TSK-019 19-06)
// 使っている状態コード: 200・400・401・403・429・503(204・304 は無い)
export type AuthResult<TData> = {
  status: ContentfulStatusCode;
  data: TData;
};

export type AuthFailureData = { success: false; message: string };
export type AuthRestartData = { success: false; restart: true; message: string };
export type AuthRetryData = { success: false; retryAfterSeconds: number; message: string };
export type AuthSuccessMessageData = { success: true; message: string };
export type AuthOtpChallengeData = {
  success: true;
  challengeId: string;
  channel: "email" | "slack";
  digitCount: number;
  expiresInMinutes: number;
  resendIntervalSeconds: number;
};
export type AuthLoginOtpStartData = AuthOtpChallengeData & { otpRequired: true };
export type AuthLoginOtpResendData = {
  success: true;
  channel: "email" | "slack";
  expiresInMinutes: number;
  resendIntervalSeconds: number;
};
export type AuthLoginSuccessData = {
  success: true;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    departmentName: string;
    companyName: string;
    mustChangePassword: boolean;
  };
};
export type AuthProfileData = {
  id: string;
  employeeNumber: string;
  name: string;
  roleId: string;
  deptName: string;
  companyName: string;
  permissions: string[];
  departments: { surrogateId: string; id: string; name: string }[];
  slackUserId: string | null;
  notificationChannel: string;
  loginOtpEnabled: boolean;
  loginOtpRequired: boolean;
  mustChangePassword: boolean;
} & WorkflowFlags;
