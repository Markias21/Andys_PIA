/** 이 기기에서 알림을 켜고 끄는 카드. */

import { card, el, messageOf, toast } from "../ui.js";

const DESCRIPTION =
  "하루에 두 번(오전 10시, 오후 10시) 비중을 확인해, 리밸런싱이 필요하면 이 기기로 알립니다. PC 가 꺼져 있어도 알림이 옵니다.";

/** @param {{loadState: () => Promise<string>, onTurnOn: () => Promise<void>, onTurnOff: () => Promise<void>}} actions */
export function notificationCard({ loadState, onTurnOn, onTurnOff }) {
  const body = el("div", {});

  async function refresh() {
    try {
      body.replaceChildren(contentOf(await loadState()));
    } catch (failure) {
      body.replaceChildren(el("p", { class: "hint", text: messageOf(failure) }));
    }
  }

  function toggle(text, action, message, variant) {
    const button = el("button", { class: `btn ${variant} btn--block`, type: "button", text });
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await action();
        toast(message);
      } catch (failure) {
        toast(messageOf(failure));
      }
      await refresh();
    });
    return button;
  }

  function contentOf(state) {
    if (state === "unsupported") {
      return el("p", { class: "hint", text: "이 브라우저에서는 알림을 받을 수 없습니다. 휴대폰의 Chrome 에서 열어 주세요." });
    }
    if (state === "blocked") {
      return el("p", { class: "hint", text: "알림이 차단되어 있습니다. 브라우저의 사이트 설정에서 알림을 허용한 뒤 다시 열어 주세요." });
    }
    return state === "on"
      ? toggle("이 기기의 알림 끄기", onTurnOff, "알림을 껐습니다.", "btn--secondary")
      : toggle("이 기기에서 알림 받기", onTurnOn, "알림을 켰습니다. 시험 알림이 오는지 확인해 주세요.", "");
  }

  refresh();
  return el("div", { class: "notifications" }, card("휴대폰 알림", el("p", { class: "hint", text: DESCRIPTION }), body));
}
