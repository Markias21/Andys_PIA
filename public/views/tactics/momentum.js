/** 전술 › 계산기의 추세 전략 입력칸. 쓰지 않을 때는 고르는 칸 하나만 보인다. */

import { LOOKBACKS, MOMENTUM_BASES, MOMENTUM_CHECKS, MOMENTUM_KINDS, MOMENTUM_MOVES, MOMENTUM_SIGNALS } from "../../core/tactics.js";
import { el, field, numberInput, selectInput } from "../../ui.js";

/** @param {{momentum: object}} draft 입력 중인 조합. 값을 바꾸면 여기에 바로 적는다. */
export function momentumFields({ momentum }, onChange) {
  const details = el("div", {});
  const number = (key, label, options) =>
    field(
      label,
      numberInput({
        value: String(momentum[key]),
        oninput: (event) => {
          momentum[key] = event.target.value.trim();
          onChange();
        },
      }),
      options,
    );
  const select = (key, label, items, options) =>
    field(
      label,
      selectInput(items, String(momentum[key]), {
        onchange: (event) => {
          momentum[key] = event.target.value;
          render();
          onChange();
        },
      }),
      options,
    );
  const pair = (...fields) => el("div", { class: "field-pair" }, fields);

  function render() {
    if (momentum.kind === "off") return details.replaceChildren();
    const isReturn = momentum.signal === "return"; // 직접 정한 기준과 비례 방식은 수익률을 볼 때만 뜻이 있다
    const isProportional = isReturn && momentum.move === "proportional";
    const limit = isProportional ? "최대 " : "";
    details.replaceChildren(
      select("signal", "추세를 보는 방법", MOMENTUM_SIGNALS, { term: "추세를 보는 방법" }),
      momentum.signal === "vote"
        ? select("every", "추세 확인 주기", MOMENTUM_CHECKS)
        : pair(select("lookback", "추세를 보는 기간", LOOKBACKS), select("every", "추세 확인 주기", MOMENTUM_CHECKS)),
      ...(isReturn ? [pair(select("basis", "비교할 기준", MOMENTUM_BASES), select("move", "비중을 옮기는 방식", MOMENTUM_MOVES))] : []),
      ...(isReturn && momentum.basis === "custom" ? [pair(number("high", "이상이면 늘림 (%)"), number("low", "이하면 줄임 (%)"))] : []),
      ...(isProportional
        ? [pair(number("slope", "1%p마다 옮기는 폭 (%p)"), number("step", "한 번에 옮길 최소 폭 (%p)", { term: "거래 줄이기" }))]
        : [number("buffer", "추세가 바뀌었다고 볼 차이 (%p)", { term: "거래 줄이기" })]),
      pair(number("up", `${limit}늘리는 폭 (%p)`), number("down", `${limit}줄이는 폭 (%p)`)),
      el(
        "label",
        { class: "check" },
        el("input", {
          type: "checkbox",
          checked: momentum.withGold,
          onchange: (event) => {
            momentum.withGold = event.target.checked;
            onChange();
          },
        }),
        "금도 내리는 추세이면 모두 팔아 채권으로 옮김",
      ),
      el("p", { class: "hint", text: "주식을 뺀 나머지 자산은 원래 비중에 비례해 줄이거나 늘립니다." }),
    );
  }

  render();
  return el("div", {}, select("kind", "추세 전략", MOMENTUM_KINDS, { term: "추세 전략" }), details);
}
