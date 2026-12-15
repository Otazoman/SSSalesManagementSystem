import { useState, useEffect } from "react";
import { BelongRelation, UserRecord } from "../_types";
import { ApiFetchError, apiFetch } from "../../_shared/hooks/use-api-fetch";
import { useAuthProfileData } from "../../_shared/data/use-auth-profile-data";
import { usePermissionContext } from "../../_shared/app/permission-context";

export function useUserProfile() {
  const [userRelations, setUserRelations] = useState<BelongRelation[]>([]);
  // 自分の所属(自分の1件を読んで取り出す)を読み終わったか。自分のIDと従業員番号がある時だけ読む
  const [relationsLoaded, setRelationsLoaded] = useState(false);
  // ログイン中のユーザーの従業員番号(ルートレイアウトが持つ権限の文脈から取る)
  const { user } = usePermissionContext();
  const employeeNumber = user?.employeeNumber ?? "";

  // 自分のプロフィールは SWR で読む(読めた内容を、そのまま画面の値にする)
  const { profile, error: profileError } = useAuthProfileData();
  useEffect(() => {
    if (profileError === undefined) return;
    // 応答が正常でない時(401 など)は、以前どおり何もせず読み込みを終える。それ以外(通信の失敗)はコンソールに出す
    if (!(profileError instanceof ApiFetchError)) {
      console.error("ユーザーIDの取得に失敗しました", profileError);
    }
  }, [profileError]);
  const userId: string = profile?.id || "";
  const slackUserId: string | null = profile?.slackUserId || null;
  const notificationChannel = (profile?.notificationChannel || "email") as "email" | "slack";
  // REQ-031: ログイン時の確認コード(OTP)。本人の設定と、会社設定で全員必須か
  const loginOtpEnabled = profile?.loginOtpEnabled === true;
  const loginOtpRequired = profile?.loginOtpRequired === true;
  // プロフィールを読み終わるまで、自分のIDがある時は所属を読み終わるまで読み込み中(失敗した時は読み終わった扱い)
  const profileLoading = profile === undefined && profileError === undefined;
  const loading = profileLoading || (userId !== "" && !relationsLoaded);

  // 自分のIDと従業員番号が決まったら、自分の1件だけ読んで所属を取る(一覧の全件は読まない)
  useEffect(() => {
    if (!userId || !employeeNumber) return;
    async function loadRelations() {
      try {
        // 自分の1件だけを読む。所属の変更がすぐ見えるよう、マスタのキャッシュ(master-row-batch)は通さない
        const rows = await apiFetch<UserRecord[]>(`/api/users/by-ids?ids=${encodeURIComponent(employeeNumber)}`);
        const me = rows.find((row) => row.employeeNumber === employeeNumber) ?? null;
        if (me && me.id === userId) {
          setUserRelations(me.relations || []);
        }
        setRelationsLoaded(true);
      } catch (err) {
        console.error("ユーザープロフィールの取得に失敗しました", err);
        setRelationsLoaded(true);
      }
    }
    void loadRelations();
  }, [userId, employeeNumber]);

  return {
    userId,
    userRelations,
    slackUserId,
    notificationChannel,
    loginOtpEnabled,
    loginOtpRequired,
    loading,
  };
}
