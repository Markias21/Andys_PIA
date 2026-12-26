/**
 * 이 기기의 휴대폰 알림. 브라우저의 푸시 구독을 만들고 그 정보를 서버에 저장한다.
 * 언제 무엇을 알릴지는 Supabase 의 알림 함수(pia-notify)가 정한다.
 */

import { ApiError } from "./core/errors.js";
import { callFunction, remove, select, upsert } from "./supabase.js";

const TABLE = "pia_push_subscriptions";
const FUNCTION = "pia-notify";

/** @returns {Promise<"unsupported" | "blocked" | "off" | "on">} */
export async function notificationState() {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";

  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription = await pushManager.getSubscription();
  if (subscription === null) return "off";
  // 만료된 구독은 서버가 지운다. 브라우저에만 남아 있으면 알림이 오지 않으므로 꺼진 것으로 본다.
  const saved = await select(TABLE, { select: "id", endpoint: `eq.${subscription.endpoint}`, order: "id" });
  return saved.length > 0 ? "on" : "off";
}

/** 구독하고 저장한 뒤 시험 알림을 받아 본다. */
export async function turnOnNotifications() {
  // 권한 창은 단추를 누른 직후에만 띄울 수 있어 가장 먼저 묻는다.
  if ((await Notification.requestPermission()) !== "granted") {
    throw new ApiError(0, "알림이 허용되지 않았습니다. 브라우저의 사이트 설정에서 알림을 허용해 주세요.");
  }
  const { publicKey } = await callFunction(FUNCTION);
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const subscription = await subscribe(pushManager, publicKey);

  const { endpoint, keys } = subscription.toJSON();
  await upsert(TABLE, "user_id,endpoint", [{ endpoint, p256dh: keys.p256dh, auth: keys.auth }]);
  await callFunction(FUNCTION, { method: "POST" });
}

export async function turnOffNotifications() {
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription = await pushManager.getSubscription();
  if (subscription === null) return;
  await remove(TABLE, { endpoint: `eq.${subscription.endpoint}` });
  await subscription.unsubscribe();
}

async function subscribe(pushManager, applicationServerKey) {
  try {
    return await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  } catch {
    throw new ApiError(0, "브라우저가 알림을 등록하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.");
  }
}
