/** 전술: 자산배분 조합을 과거 데이터로 백테스트하고 비교한다. 계산 결과만 보여주고 무엇을 사라고 권하지 않는다. */

import { el, emptyState, help, messageOf, pageHead } from "../../ui.js";
import { calculatorScreen } from "./calculator.js";
import { chartsScreen } from "./charts.js";
import { rulesScreen } from "./rules.js";
import { searchScreen } from "./search.js";
import { summaryScreen } from "./summary.js";

const TABS = [
  { path: "tactics", label: "요약", screen: summaryScreen },
  { path: "tactics/calc", label: "계산기", screen: calculatorScreen },
  { path: "tactics/charts", label: "그래프", screen: chartsScreen },
  { path: "tactics/search", label: "탐색", screen: searchScreen },
  { path: "tactics/rules", label: "규칙", screen: rulesScreen },
];

/**
 * @param {string} path 지금 주소
 * @param {typeof import("../../tactics.js")} tools 데이터 읽기, 조합 저장, 전체 조합 계산
 */
export function tacticsView(path, tools) {
  const { screen } = TABS.find((tab) => tab.path === path);
  const body = el("div", {});

  async function load() {
    body.replaceChildren(el("p", { class: "hint", text: "불러오는 중입니다." }));
    let data;
    try {
      data = await tools.loadTactics();
    } catch (failure) {
      const retry = el("button", { class: "btn", type: "button", text: "다시 시도", onclick: load });
      body.replaceChildren(emptyState("불러오지 못했습니다", messageOf(failure), retry));
      return;
    }
    body.replaceChildren(el("div", { class: "stack" }, screen(data, tools)), footnote(data));
  }

  load();
  return el(
    "div",
    {},
    pageHead("전술", help("전술")),
    el(
      "nav",
      { class: "segmented segmented--wide", "aria-label": "전술 메뉴" },
      TABS.map((tab) =>
        el("a", {
          class: `segmented__item${tab.path === path ? " segmented__item--on" : ""}`,
          href: `#/${tab.path}`,
          text: tab.label,
          "aria-current": tab.path === path ? "page" : null,
        }),
      ),
    ),
    body,
  );
}

function footnote({ updated, months }) {
  return el(
    "div",
    { class: "footnote" },
    el("p", {
      class: "hint",
      text: "과거 데이터로 계산한 백테스트이며 미래 수익을 보장하지 않습니다. 세금, 환전 비용, 운용보수는 반영하지 않았습니다.",
    }),
    el("p", { class: "hint", text: `데이터 기준일: ${updated} (${months.at(-1)}까지의 월별 자료)` }),
  );
}
