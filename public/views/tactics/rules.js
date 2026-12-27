/** 전술 › 규칙: 같은 비중에 여러 리밸런싱 규칙을 적용한 결과. */

import { CHECKS, SORTS, bandGrid, comboName, evaluate, ruleName, ruleParts, rulesToCompare } from "../../core/tactics.js";
import { card, el, help } from "../../ui.js";
import { dataTable, rate, ratio, scenarioPicker, segmented, small } from "./shared.js";

const FORMATS = { sharpe: ratio, cagr: rate, mdd: (value) => rate(value, 1) };
const MAX_HEAT = 45; // 가장 좋은 칸의 색 농도(%)

/** 다른 화면에 다녀와도 고른 지표를 유지한다. */
let metric = SORTS[0].code;

export function rulesScreen(data, tools) {
  const combo = tools.currentCombo();
  const body = el("div", { class: "stack" });
  const render = () => body.replaceChildren(gridCard(data, tools, combo), listCard(data, tools, combo));
  render();
  return [
    card(
      el("div", { class: "card__title" }, el("h2", { text: "비교할 조합" }), help("세 가지 기준")),
      el("p", { class: "tactics-mix", text: comboName(combo) }),
      scenarioPicker(tools, render),
      el("p", { class: "hint" }, "비중과 지금 규칙은 ", el("a", { class: "text-link", href: "#/tactics/calc", text: "계산기" }), "에서 바꿉니다."),
    ),
    body,
  ];
}

/** 아래로 벗어난 범위를 줄에, 위로 벗어난 범위를 칸에 두고 한 지표를 비교한다. */
function gridCard(data, tools, combo) {
  const { below: currentBelow, above: currentAbove, check, kind } = combo.rule;
  const { belows, aboves } = bandGrid(combo.rule);
  const results = belows.map((below) =>
    aboves.map((above) => evaluate(data, { ...combo, rule: { kind: "band", below, above, check } }, tools.currentScenario()).metrics),
  );
  const isCurrent = (row, column) => kind === "band" && belows[row] === currentBelow && aboves[column] === currentAbove;

  const table = el("div", {});
  const render = () => {
    const values = results.map((row) => row.map((metrics) => metrics[metric]));
    const known = values.flat().filter((value) => !Number.isNaN(value));
    const [low, high] = [Math.min(...known), Math.max(...known)];
    const cell = (value, isMarked) => {
      const node = el("span", { class: `heat${isMarked ? " heat--current" : ""}`, text: FORMATS[metric](value) });
      if (high > low && !Number.isNaN(value)) {
        node.classList.add("heat--positive");
        node.style.setProperty("--heat", `${Math.round(((value - low) / (high - low)) * MAX_HEAT)}%`);
      }
      return node;
    };
    table.replaceChildren(
      dataTable(
        ["아래로 \\ 위로", ...aboves.map((above) => `+${above}%`)],
        belows.map((below, row) => ({ cells: [`-${below}%`, ...values[row].map((value, column) => cell(value, isCurrent(row, column)))] })),
        "아래와 위의 범위를 따로 바꾼 비교",
      ),
    );
  };
  render();
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "아래와 위의 범위 비교" }), help("리밸런싱 범위")),
    segmented(SORTS, metric, "비교할 지표", (code) => {
      metric = code;
      render();
    }),
    table,
    el("p", {
      class: "hint",
      text:
        `${CHECKS.find(({ code }) => code === check).name} 기준입니다. 색이 진할수록 결과가 좋습니다.` +
        (kind === "band" ? " 테두리가 있는 칸이 지금 규칙입니다." : ""),
    }),
    el("p", { class: "hint", text: "칸 사이의 차이가 작으면 우연일 수 있으므로, 가장 좋은 한 칸보다 주변까지 고르게 좋은 범위를 보세요." }),
  );
}

function listCard(data, tools, combo) {
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "리밸런싱 규칙 비교" }), help("리밸런싱")),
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
    el("p", { class: "hint", text: "주기는 평균 몇 년에 한 번 리밸런싱했는지입니다." }),
  );
}
