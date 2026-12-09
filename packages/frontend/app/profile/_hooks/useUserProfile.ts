import { useState, useEffect } from "react";
import { BelongRelation, UserRecord } from "../_types";
import { ApiFetchError } from "../../_shared/hooks/use-api-fetch";
import { useAuthProfileData } from "../../_shared/data/use-auth-profile-data";

export function useUserProfile() {
  const [userRelations, setUserRelations] = useState<BelongRelation[]>([]);
  // 自分の所属(一覧から取り出す)を読み終わったか。自分のIDがある時だけ読む
  const [relationsLoaded, setRelationsLoaded] = useState(false);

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

  // 自分のIDが決まったら、所属を読む(ID が変わらない限り1回だけ)
  useEffect(() => {
    if (!userId) return;
    async function loadRelations() {
      try {
        const res = await fetch("/api/users?status=all", {
          headers: { "Content-Type": "application/json" },
          credentials: "include",
        });
        if (res.ok) {
          const allUsers: UserRecord[] = await res.json();
          const me = allUsers.find((u) => u.id === userId);
          if (me) {
            setUserRelations(me.relations || []);
            setRelationsLoaded(true);
            return;
          }
        }
        setRelationsLoaded(true);
      } catch (err) {
        console.error("ユーザープロフィールの取得に失敗しました", err);
        setRelationsLoaded(true);
      }
    }
    void loadRelations();
  }, [userId]);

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
