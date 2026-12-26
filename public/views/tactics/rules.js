/** 전술 › 규칙: 같은 비중에 여러 리밸런싱 규칙을 적용한 결과. */

import { comboName, evaluate, ruleName, ruleParts, rulesToCompare } from "../../core/tactics.js";
import { card, el, help } from "../../ui.js";
import { dataTable, rate, ratio, scenarioPicker, small } from "./shared.js";

export function rulesScreen(data, tools) {
  const combo = tools.currentCombo();
  const table = el("div", {});
  const render = () =>
    table.replaceChildren(
      dataTable(
        ["규칙", "연수익률", "샤프지수", "MDD", "최악의 해", "주기"],
        rulesToCompare(combo.rule).map((rule) => {
          const { metrics } = evaluate(data, { ...combo, rule }, tools.currentScenario());
          const [name, check] = ruleParts(rule);
          const isCurrent = ruleName(rule) === ruleName(combo.rule);
          return {
            isCurrent,
            cells: [
              [name, ...[check, isCurrent && "지금 규칙"].filter(Boolean).map(small)],
              rate(metrics.cagr),
              ratio(metrics.sharpe),
              rate(metrics.mdd, 1),
              rate(metrics.worstYear.value, 1),
              metrics.yearsPerRebalance === null ? "없음" : `${metrics.yearsPerRebalance.toFixed(1)}년`,
            ],
          };
        }),
        "리밸런싱 규칙 비교",
      ),
    );
  render();
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "리밸런싱 규칙 비교" }), help("리밸런싱 범위")),
    el("p", { class: "tactics-mix", text: comboName(combo) }),
    scenarioPicker(tools, render),
    table,
    el("p", { class: "hint", text: "주기는 평균 몇 년에 한 번 리밸런싱했는지입니다." }),
    el("p", { class: "hint" }, "비중과 지금 규칙은 ", el("a", { class: "text-link", href: "#/tactics/calc", text: "계산기" }), "에서 바꿉니다."),
  );
}
