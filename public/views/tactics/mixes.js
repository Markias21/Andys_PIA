/** 전술 › 규칙의 비중별 비교: 비중마다 리밸런싱만 한 결과와 추세 전략을 더한 결과를 한 줄에 이어 그린다. */

import { seriesColor } from "../../chart.js";
import { SORTS, WITHOUT_MOMENTUM, isSameCombo, mixesToCompare, momentumName, strategyToCompare, weightsText } from "../../core/tactics.js";
import { plotLegend } from "../../plots.js";
import { card, el, help } from "../../ui.js";
import { openInCalculator, rate, ratio, segmented } from "./shared.js";

const FORMATS = { sharpe: ratio, cagr: (value) => rate(value, 1), mdd: (value) => rate(value, 1) };
/** 점도표와 같은 색을 쓴다. */
const COLORS = { stock: 0, rank: 1, off: 2 };
const EDGE = 4; // 점이 잘리지 않도록 양 끝에 두는 여백(%)

/** 다른 화면에 다녀와도 고른 지표를 유지한다. */
let metric = SORTS[0].code;

/** @param {(combo: object) => object} measure 고른 기준과 기간으로 한 조합의 지표를 계산한다 */
export function mixesCard(measure, tools, combo) {
  const momentum = strategyToCompare(combo);
  const rows = mixesToCompare(combo).map((weights) => ({
    weights,
    before: measure({ ...combo, weights, momentum: WITHOUT_MOMENTUM }),
    after: measure({ ...combo, weights, momentum }),
  }));
  const chart = el("div", {});
  const render = () => chart.replaceChildren(rangeRows(rows, tools, combo, momentum));
  render();
  return card(
    el("div", { class: "card__title" }, el("h2", { text: "비중별 비교" }), help("비중별 비교")),
    segmented(SORTS, metric, "비교할 지표", (code) => {
      metric = code;
      render();
    }),
    plotLegend([
      { name: "리밸런싱만", color: COLORS.off },
      { name: momentumName(momentum), color: COLORS[momentum.kind] },
    ]),
    chart,
    el("p", { class: "hint", text: "비중은 주식 / 금 / 국채 10년 / 단기채 / 현금 순서입니다. 오른쪽에 있을수록 좋고, 누르면 계산기에서 엽니다." }),
  );
}

function rangeRows(rows, tools, combo, momentum) {
  const format = FORMATS[metric];
  const all = rows.flatMap(({ before, after }) => [before[metric], after[metric]]);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const at = (value) => (high > low ? EDGE + ((value - low) / (high - low)) * (100 - 2 * EDGE) : 50);
  return el(
    "div",
    { class: "range-rows" },
    rows.map(({ weights, before, after }) => {
      const [from, to] = [at(before[metric]), at(after[metric])];
      const line = el("span", { class: "range-rows__line" });
      line.style.left = `${Math.min(from, to)}%`;
      line.style.width = `${Math.abs(to - from)}%`;
      const target = { ...combo, weights, momentum };
      const isCurrent = isSameCombo({ ...target, momentum: combo.momentum }, combo);
      return el(
        "div",
        { class: `range-rows__row${isCurrent ? " range-rows__row--current" : ""}` },
        openInCalculator(tools, target, weightsText(weights)),
        el("div", { class: "range-rows__track", "aria-hidden": "true" }, line, dot(from, COLORS.off), dot(to, COLORS[momentum.kind])),
        el("span", { class: "range-rows__value", text: `${format(before[metric])} → ${format(after[metric])}` }),
      );
    }),
  );
}

function dot(at, color) {
  const node = el("span", { class: "range-rows__dot" });
  node.style.left = `${at}%`;
  node.style.background = seriesColor(color);
  return node;
}
